// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 的 manifest：一个身份 + catalog / history 两个切面。
 *
 * 不引入凭据端口：`createFmpVenue()` 的行为已经收在 provider 里，
 * `fmpManifests({ auth, intraday })` 只是把同一个 venue 包成切面。于是：
 *  - `intraday` 是**注册期**输入，直接决定 `history.caps.timeframes`
 *    （开 = 全周期，关 = 只有日/周/月）；caps 没说支持的周期核心会先挡掉，
 *    所以能力表与行为不会再打架（没有「菜单里有、点了报错」）；
 *  - 配置字段本身仍是 volatile，但 manifest 是注册期数据 —— 在线改开关不会换
 *    周期表，需要重新加载插件（注册日志与 README 都写了这条）；
 *  - API Key 只在内存里解析，不进 manifest、不进错误、不进日志。
 *
 * 没有 stream 切面（FMP 没有推送）；湖驱动与详情 provider 仍走旧服务面。
 *
 * @module dsh-invest-provider-fmp/shared/manifest
 */

import type {
  Bar,
  CatalogFacet,
  DetailFacet,
  DetailPorts,
  EgressPort,
  LakeFacet,
  HistoryFacet,
  MarketDecl,
  DataKind,
  Resolution,
  Timeframe,
  SymbolRow,
  Venue,
  VenueManifest,
} from 'dsh-invest';
import { fmpDetailProvider } from '../host/detail.ts';
import { fmpError } from '../host/errors.ts';
import { fmpFxCatalogFacet } from '../host/fx-catalog.ts';
import { fmpFxHistoryFacet } from '../host/fx-history.ts';
import { createFmpDriver, WEIGHT_PER_MINUTE } from '../host/lake.ts';
import { US_STOCK_CALENDAR } from './calendar.ts';
import { fmpExecutionFacet } from '../host/execution.ts';
import { createFmpVenue, type FmpVenueOptions } from '../host/venue.ts';
import { fmpSymbolOf } from '../host/symbol.ts';
import {
  INTRADAY_TIMEFRAMES,
  SOURCE_DESCRIPTION,
  SOURCE_ID,
  SOURCE_LABEL,
  SOURCE_LINKS,
} from './descriptor.ts';
import { FX_DESCRIPTION, FX_LABEL, FX_VENUE_ID, fmpFxAccepts } from './fx.ts';

/** 契约层周期 → Vela（FMP venue 只认 Vela）。 */
const VELA_OF: Readonly<Record<string, string>> = Object.freeze({
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
  '1w': 'W',
  '1M': 'M',
});

/** Vela → 契约层；未知周期跳过。 */
const RESOLUTION_OF: Readonly<Record<string, Resolution>> = Object.freeze(
  Object.fromEntries(Object.entries(VELA_OF).map(([resolution, vela]) => [vela, resolution as Resolution])),
);

/** 这个 venue 能如实验证的周期。 */
function resolutionsOf(venue: Venue): Resolution[] {
  return venue.timeframes.flatMap((vela) => {
    const resolution = RESOLUTION_OF[vela];
    return resolution === undefined ? [] : [resolution];
  });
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

/** 引擎默认窗口：与 HostFeed 的 30 天一致；调用方给了 from/to 就用它的。 */
const DEFAULT_WINDOW_MS = 30 * 86_400_000;

/** 历史切面：委托 venue 的分块/聚合/窗口；周期表就是 venue 的 `timeframes`。 */
function historyOf(venue: Venue): HistoryFacet {
  const timeframes = resolutionsOf(venue);
  return {
    caps: {
      timeframes,
      pageSize: venue.maxLimit,
      adjust: ['none'],
      notCoveredStatus: venue.notCoveredStatus,
      planes: { stock: 'stock:us' },
    },
    async fetch(q, port: EgressPort) {
      /*
       * `intraday` 是注册期开关：关掉时 caps 里没有分钟周期，核心会在校验层挡掉；
       * 但直接走 venue / 老路由仍可能把 `1m` 送进来。这里与 sse/szse 同型，先按
       * caps 拒绝（not-covered），而不是让 `bars()` 报 upstream-error —— 后者会
       * 让图表把「这个源没开这个周期」当成上游故障去重试。
       */
      if (!timeframes.includes(q.series.timeframe)) {
        throw fmpError(
          'not-covered',
          `fmp 不提供周期 ${String(q.series.timeframe)}:${
            (INTRADAY_TIMEFRAMES as readonly string[]).includes(q.series.timeframe)
              ? '盘中周期需要在插件设置里打开 intraday 并重新加载插件'
              : '未知周期'
          }。`,
        );
      }
      const vela = VELA_OF[q.series.timeframe];
      if (vela === undefined) throw new Error(`fmp 不支持周期 ${q.series.timeframe}。`);
      if (venue.bars === undefined) throw new Error('fmp venue 没有 bars。');
      const to = q.to ?? Date.now();
      const from = q.from ?? to - DEFAULT_WINDOW_MS;
      const bars = await venue.bars(
        {
          ticker: q.series.symbol,
          timeframe: vela,
          from,
          to,
          limit: q.limit ?? venue.maxLimit,
          ...(q.credentials === undefined ? {} : { credentials: q.credentials }),
        },
        { fetchJson: port.fetchJson },
      );
      return { bars: bars.map(toBar) };
    },
    ...(venue.classifyError === undefined ? {} : { classifyError: venue.classifyError }),
  };
}

/** 目录切面：委托 venue 的两级目录降级。 */
function catalogOf(venue: Venue): CatalogFacet {
  return {
    caps: {},
    async list(_market, port): Promise<readonly SymbolRow[]> {
      if (venue.symbols === undefined) throw new Error('fmp venue 没有 symbols。');
      const rows = await venue.symbols({ fetchJson: port.fetchJson });
      return rows.map((row) => ({
        ticker: row.ticker,
        ...(row.description === undefined ? {} : { description: row.description }),
        ...(row.type === undefined ? {} : { type: row.type }),
        ...(row.mintick === undefined ? {} : { mintick: row.mintick }),
        ...(row.price === undefined ? {} : { price: row.price }),
        ...(row.changePct === undefined ? {} : { changePct: row.changePct }),
        ...(row.marketCap === undefined ? {} : { marketCap: row.marketCap }),
      }));
    },
  };
}

/** profile/news 的 detail 切面：复用旧 provider 的解析与凭据解析。 */
function detailOf(options: FmpVenueOptions): DetailFacet {
  const provider = fmpDetailProvider({ auth: options.auth, ...(options.base === undefined ? {} : { base: options.base }) });
  const shim = (port: EgressPort): DetailPorts => ({
    fetchJson: port.fetchJson,
    now: Date.now,
    warn: (message: string) => console.warn(`[dsh-invest-provider-fmp] ${message}`),
  });
  return {
    caps: { sections: ['profile', 'news'], planes: ['stock:us'] },
    priority: provider.priority ?? 100,
    accepts: (ref) => provider.accepts({ venue: ref.venue, ticker: ref.symbol }),
    profile: (q, port) => provider.profile!(q, shim(port)),
    news: (q, port) => provider.news!(q, shim(port)),
  };
}

/** 湖切面：复用旧驱动，caps 用规范 marketKey（`stock`）。 */
function lakeOf(options: FmpVenueOptions): LakeFacet {
  return {
    caps: {
      markets: ['stock'],
      kinds: ['trade'],
      weightPerMinute: WEIGHT_PER_MINUTE,
      calendars: { stock: US_STOCK_CALENDAR },
    },
    map: { venue: SOURCE_ID, marketType: 'stock' },
    create(port: EgressPort) {
      const bars = createFmpDriver(port.fetchJson as never, {
        auth: options.auth,
        ...(options.base === undefined ? {} : { base: options.base }),
        intraday: options.intraday,
      });
      // 核心从 `create()` 返回的对象读市场元数据；只放 bars 会丢掉 timeframes
      // 与 calendar，/markets 就会按核心默认的 11 档显示。
      const driver: {
        readonly id: string;
        readonly marketTypes: readonly string[];
        readonly kinds: readonly DataKind[];
        readonly timeframes: readonly Timeframe[];
        readonly calendar: typeof bars.calendar;
        readonly bars: typeof bars;
      } = {
        id: bars.id,
        marketTypes: bars.marketTypes,
        kinds: bars.kinds,
        timeframes: bars.timeframes,
        calendar: bars.calendar,
        bars,
      };
      return driver;
    },
  };
}

/**
 * 造 FMP 的 manifest。
 * @param options - 凭据解析器与注册期的 `intraday`（决定 caps 的周期表）。
 * @returns 单元素数组（一个 venue 一份 manifest）。
 */
export function fmpManifests(options: FmpVenueOptions): readonly VenueManifest[] {
  const venue = createFmpVenue(options);
  const market: MarketDecl = {
    family: 'stock',
    display: { zh: '美股', en: 'US equities' },
    symbols: { matches: (ticker) => fmpSymbolOf(ticker) !== undefined },
    ...(venue.clock === undefined ? {} : { clock: venue.clock }),
  };
  return [{
    id: SOURCE_ID,
    display: SOURCE_LABEL,
    description: SOURCE_DESCRIPTION,
    links: [...SOURCE_LINKS],
    // 宿主按工作区解析交易所连接凭据（`HistoryQuery.credentials`）；
    // 读不到时 provider 自己回退配置明文 / 凭据域 / 启动环境。
    requiresApiKey: true,
    assetClass: 'equity',
    // FMP 的 official 股票 logo；模板过 `/sources`，客户端逐标的渲染。
    symbolIcon: 'https://financialmodelingprep.com/image-stock/{ticker}.png',
    marketType: 'stock',
    order: 14,
    markets: [market],
    facets: {
      catalog: catalogOf(venue),
      history: historyOf(venue),
      detail: detailOf(options),
      lake: lakeOf(options),
      // 全周期执行器：湖里有什么周期就用什么（开了 intraday 就是分钟线）。
      execution: fmpExecutionFacet(SOURCE_ID, 'stock', (mode) => `${mode}:fmp:us-stock`),
    },
  }, dailyManifest(options, venue), fxManifest(options)];
}

/**
 * 外汇 venue：目录 + 日 / 周 / 月 K 线。
 *
 * 与美股分开一个 venue，因为市场族、时钟与平面都不同；也不挂湖与执行面 ——
 * 这条路只回答「有哪些货币对、怎么画图」。
 */
function fxManifest(options: FmpVenueOptions): VenueManifest {
  const base = options.base === undefined ? {} : { base: options.base };
  return {
    id: FX_VENUE_ID,
    display: FX_LABEL,
    description: FX_DESCRIPTION,
    links: [...SOURCE_LINKS],
    requiresApiKey: true,
    assetClass: 'fx',
    marketType: 'fx',
    order: 19,
    markets: [{
      family: 'fx',
      display: { zh: '外汇', en: 'Foreign exchange' },
      symbols: { matches: fmpFxAccepts },
      clock: {
        timezone: 'UTC',
        sessions: [{ open: '00:00', close: '24:00' }],
      },
    }],
    facets: {
      catalog: fmpFxCatalogFacet({ auth: options.auth, ...base }),
      history: fmpFxHistoryFacet({ auth: options.auth, ...base }),
    },
  };
}

/**
 * 日线变体：身份是 `fmp-1d`，行情仍读 `fmp/stock` 的 **1d** 序列。
 *
 * 核心按 `(venue, market, mode)` 投影执行器，同一个 `fmp:stock` 放不下第二个
 * 模拟盘；`-1d` 后缀让执行器 id 变成 `paper:fmp:us-stock:1d`，与全周期执行器
 * 并存。它不声明 lake：`fmp/stock` 的驱动已由主 venue 注册。
 */
function dailyManifest(options: FmpVenueOptions, venue: ReturnType<typeof createFmpVenue>): VenueManifest {
  const market: MarketDecl = {
    family: 'stock',
    display: { zh: '美股（日线）', en: 'US equities (daily)' },
    symbols: { matches: (ticker) => fmpSymbolOf(ticker) !== undefined },
    ...(venue.clock === undefined ? {} : { clock: venue.clock }),
  };
  return {
    id: 'fmp-1d',
    display: { zh: 'FMP 美股日线', en: 'FMP US Daily' },
    description: SOURCE_DESCRIPTION,
    links: [...SOURCE_LINKS],
    requiresApiKey: true,
    assetClass: 'equity',
    marketType: 'stock',
    order: 15,
    markets: [market],
    facets: {
      catalog: catalogOf(venue),
      history: historyOf(venue),
      // 资讯只有一份：日线变体与主 venue 共用同一个详情源（`fmp` 的 accepts
      // 也收 `fmp-1d`），这里再注册一次会在场景里出现两个候选。
      execution: fmpExecutionFacet('fmp', 'stock', (mode) => `${mode}:fmp:us-stock:1d`, '1d'),
    },
  };
}
