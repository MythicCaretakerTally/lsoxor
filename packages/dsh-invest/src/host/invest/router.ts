// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * M3 Router：把一次目录/历史/报价读取折成**一个开放信封**，并为读路径留下
 * 唯一的 single-flight 与命中计数。
 *
 * 三件事:
 *  1. 用 {@link InvestDirectory} 选源（不碰网络）；
 *  2. 用 `HostFeed` 取数（湖/缓存/上游的分层仍在它里面，Router 只读它的 `sources`）；
 *  3. 把所有失败折成数据面的封闭码表 —— `bad-args` / `not-covered` /
 *     `rate-limited` / `upstream-error` / `cancelled`。`stale` 是载荷标记，
 *     不是错误。
 *
 * 单飞在这里、也**只在这里**：键是规范化后的 `(venue, ticker, timeframe, from,
 * to, limit, session)`，值是那次读的 Promise。`HostFeed` 内部仍有自己的缓存与
 * 单飞（它按工作区/设置重建，生命周期与 Router 不同），但「同一个查询此刻打了
 * 几次上游」这个问题从此只有一处能回答 —— {@link RouterStats}。
 *
 * HTTP 层只做查询串解析与状态码映射（`routes.ts`）；这一层不碰 `req/res`。
 *
 * @module dsh-invest/host/invest/router
 */

import type {
  FeedBar,
  FeedResult,
  FeedSources,
  FeedSymbolsResult,
  FeedTickersResult,
  HostFeed,
  Venue,
  VenueQuery,
  VenueTicker,
  VenueSymbol,
} from '../feed/index.ts';
import { DEFAULT_LIMIT, FeedError, MAX_LIMIT, timeframeMs } from '../feed/index.ts';
import { declaredMarketsOf } from '../feed/venues.ts';
import { barGaps, calendarGaps, type BarGap } from '../feed/gaps.ts';
import { describeError } from '../../shared/errors.ts';
import { createFlightLedger } from '../feed/flight.ts';
import type { InvestDirectory } from './directory.ts';
import {
  instrumentSymbolOf,
  marketOfKey,
  splitTickerMarket,
  type ContractSpec,
  type MarketFamily,
  type MarketKey,
  type SeriesKey,
} from '../../shared/invest/identity.ts';
import type { TopicSink } from './hub/topics.ts';
import type { InvestHub } from './hub/index.ts';
import { canonicalTimeframe, type Timeframe } from '../../shared/market/time.ts';
import { velaTimeframe } from '../../shared/invest/timeframe.ts';
import {
  barPlaneKeyOf,
  barSample,
  barsSceneOf,
  noteBarAttempt,
  noteBarIncumbent,
  orderBarCandidates,
  retryableBarError,
  attemptedUpstream,
  type BarSelection,
} from './bars-selection.ts';
import { SCENE_MIN_ATTEMPT_MS } from './scenes/arbiter.ts';

/** 数据面封闭码表；`stale` 不在其中。 */
export type DataErrorCode =
  | 'bad-args'
  | 'not-covered'
  | 'rate-limited'
  | 'upstream-error'
  | 'cancelled';

/** 一个开放信封：成功带数据与 `asOf`，失败带码与一句话。 */
export type DataResult<T> =
  | { readonly ok: true; readonly data: T; readonly asOf: number; readonly stale?: true }
  | { readonly ok: false; readonly code: DataErrorCode; readonly message: string };

/** 一次历史读取。 */
export interface HistoryRequest {
  /** 场所 id。 */
  readonly venue: string;
  /** 源侧 ticker（不含 venue / 市场段）。 */
  readonly ticker: string;
  /** 规范市场键；结构化入口里显式给。 */
  readonly market?: string;
  /** 契约层周期（`'1d'` / `'1w'` / `'1M'` / `'1h'` …）。 */
  readonly timeframe: string;
  readonly from?: number;
  readonly to?: number;
  readonly limit?: number;
  /** 常规/扩展时段；缺省 regular。 */
  readonly session?: 'regular' | 'extended';
  /**
   * **先画后补**：只回盘上现成的几根，不补缺口、不碰上游。
   *
   * 图表首屏拿它先把蜡烛画出来，随后再发一次不带它的同一窗口请求修正。
   * 带洞的结果会标 `partial`，调用方不能把它当成最终答案。
   */
  readonly partial?: boolean;
}

/** 历史结果。 */
export interface HistoryData {
  readonly venue: string;
  readonly bars: readonly FeedBar[];
  /**
   * 区间被 `limit`（含缺省与 venue 上限）截断：返回的只是**末尾几根**，不是
   * 「这段就这么多」。没有这个标记时，一次截断和一次完整读在载荷上无法区分。
   */
  readonly truncated?: true;
  /** 这是「先画后补」的第一帧：可能带洞，随后还会用完整读替换。 */
  readonly partial?: true;
}

/**
 * 一次序列读取：与 {@link HistoryRequest} 同形，但返回值带**来源**与**缺口**。
 *
 * 分开而不是给 HistoryRequest 加字段：`/router/history` 的响应形状是既有契约，
 * 而 `query()` 的调用方（回测、Agent 动作、未来的 Remote 流）需要的恰是那两个
 * 额外的答案。
 */
/**
 * 所有覆盖 `instrument + 周期` 的候选；没有候选表时退回单候选 `resolveSeriesOf`，
 * 让旧测试替身与旧行为不变。
 * @param directory - 目录。
 * @param feed - 行情面（执行源回退）。
 * @param instrument - 原始 instrument。
 * @param timeframe - 契约周期。
 * @returns 候选或一个失败信封。
 */
/** 一次序列读取的身份（缺字段时由 Router 回 `bad-args`）。 */
interface SeriesTarget {
  readonly venue?: string;
  readonly ticker?: string;
  readonly market?: string;
  readonly type?: string;
}

/** 结构化身份；venue/ticker 有一项为空时 undefined。 */
function structuredRefOf(target: SeriesTarget): {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly type?: string;
} | undefined {
  if (target.venue === undefined || target.venue.trim() === '' || target.ticker === undefined || target.ticker.trim() === '') {
    return undefined;
  }
  return {
    venue: target.venue.trim().toLowerCase(),
    ticker: target.ticker,
    ...(target.market === undefined || target.market === '' ? {} : { market: target.market }),
    ...(target.type === undefined || target.type === '' ? {} : { type: target.type }),
  };
}

/** 诊断/主题用的可读标签。 */
function labelOf(target: { readonly venue: string; readonly ticker: string; readonly market?: string }): string {
  return instrumentSymbolOf({ ...target, venue: target.venue.trim().toLowerCase() });
}

function resolveSeriesCandidates(
  directory: InvestDirectory,
  feed: HostFeed,
  target: SeriesTarget,
  timeframe: string,
): { ok: true; value: readonly ResolvedSeries[] } | { ok: false; result: DataResult<never> } {
  const parsed = resolveTimeframe(timeframe);
  if (parsed === undefined) return { ok: false, result: fail('bad-args', `周期 ${timeframe} 不是合法的周期`) };
  const { canonical, vela } = parsed;
  const ref = structuredRefOf(target);
  if (ref === undefined) {
    return { ok: false, result: fail('bad-args', 'venue 与 ticker 必填') };
  }
  /*
   * 候选为空时回落到单序列选源，兜住「目录没有、feed 认识」的交易所 Key 派生源。
   */
  const venues = directory.resolveHistoryRefCandidates(ref, vela);
  const resolved: ResolvedSeries[] = venues.map((venue) => {
    const split = ref.market === undefined
      ? splitMarketPrefix(venue, ref.ticker)
      : { ticker: ref.ticker, market: ref.market };
    return {
      venue,
      ticker: split.ticker,
      ...(split.market === undefined ? {} : { market: split.market }),
      timeframe: canonical,
      vela,
    };
  });
  if (resolved.length > 0) return { ok: true, value: resolved };
  const single = resolveSeriesOf(directory, feed, target, timeframe);
  return single.ok ? { ok: true, value: [single.value] } : single;
}

export interface SeriesQuery {
  /** 场所 id。 */
  readonly venue: string;
  /** 源侧 ticker（不含 venue / 市场段）。 */
  readonly ticker: string;
  readonly market?: string;
  /** 目录行的资产类别 / 市场类型；参与候选匹配，不参与上游请求。 */
  readonly type?: string;
  /** 契约层周期，如 `'1d'`。 */
  readonly timeframe: string;
  readonly from?: number;
  readonly to?: number;
  readonly limit?: number;
  readonly session?: 'regular' | 'extended';
  /** 先画后补的第一帧；见 {@link HistoryRequest.partial}。 */
  readonly partial?: boolean;
}

/** 这段数据实际由哪层给出；混合就 mixed。 */
export type DataFrameSource = 'cold' | 'hot' | 'upstream' | 'mixed' | 'unknown';

/** 一次序列读取的结果。 */
export interface DataFrame {
  readonly venue: string;
  readonly ticker: string;
  readonly timeframe: Timeframe;
  readonly bars: readonly FeedBar[];
  /** 这段数据实际由哪层给出；混合就 mixed。 */
  readonly source: DataFrameSource;
  readonly stale?: true;
  /** `[from,to]` 内按周期步长算出的空洞（数据真的缺了，不是「来自别的层」）。 */
  readonly gaps?: readonly BarGap[];
  /** 区间被 `limit`（含缺省与 venue 上限）截断：无法据此判断完整性。 */
  readonly truncated?: true;
  /** 先画后补的第一帧：可能带洞，调用方随后还会要一次完整读。 */
  readonly partial?: true;
}

/** 一次冷段覆盖查询。 */
export interface CoverageRequest {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly timeframe: string;
  readonly from: number;
  readonly to: number;
}

/** 冷段覆盖：`bars` 是湖里这个区间的根数；`gaps` 是湖没覆盖到的区间。 */
export interface CoverageData {
  readonly complete: boolean;
  readonly bars: number;
  readonly gaps: readonly BarGap[];
}

/** 一次报价读取。 */
export interface QuoteRequest {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/** 报价结果。 */
export interface QuoteData {
  readonly venue: string;
  readonly ticker: VenueTicker;
}

/** 一次目录读取。 */
export interface CatalogRequest {
  /** 只读这一个 venue；缺省合并所有能枚举的源。 */
  readonly venue?: string;
  /** 市场过滤；M2 的旧 `Venue` 没有市场轴，先原样带着。 */
  readonly market?: string;
}

/** 一个 venue 的目录读取失败（不阻塞其它 venue）。 */
export interface CatalogFailure {
  readonly venue: string;
  readonly code: DataErrorCode;
  readonly message: string;
}

/** 目录结果：用到的 venue + 按 ticker 去重后的行 + 被降级的 venue。 */
export interface CatalogData {
  readonly venues: readonly string[];
  readonly rows: readonly VenueSymbol[];
  readonly failures?: readonly CatalogFailure[];
}

/**
 * Router 的命中计数（`/health` 的 `router` 段）。
 *
 * 三个层次按「这次读有没有用到它」各加一：一次 `mixed` 读会同时给两层 +
 * 1，所以三项之和不等于请求数 —— 这里要回答的是「每层被用了多少次」，不是
 * 「请求被分成了几类」。
 */
export interface RouterStats {
  hitLake: number;
  hitCache: number;
  upstream: number;
  /** 并发合并掉的请求数（真正落到上游/湖的只有一次）。 */
  singleFlight: number;
  /** 数据面失败按封闭码表计数；`stale` 不是错误，不进这里。 */
  errors: Record<DataErrorCode, number>;
}

/** 造一份可共享的计数对象（装配侧把它同时交给 Router 与 `/health`）。 */
export function createRouterStats(): RouterStats {
  return {
    hitLake: 0,
    hitCache: 0,
    upstream: 0,
    singleFlight: 0,
    errors: { 'bad-args': 0, 'not-covered': 0, 'rate-limited': 0, 'upstream-error': 0, cancelled: 0 },
  };
}

/** 一条订阅的句柄。 */
export interface OpenData {
  stop(): void;
}

/** Router 面。 */
export interface InvestRouter {
  history(q: HistoryRequest): Promise<DataResult<HistoryData>>;
  catalog(q?: CatalogRequest): Promise<DataResult<CatalogData>>;
  quote(q: QuoteRequest): Promise<DataResult<QuoteData>>;
  /** 读一段序列；来源与缺口显式返回。 */
  query(q: SeriesQuery): Promise<DataResult<DataFrame>>;
  /** 单一 venue 的目录；`/data/:venue/symbols` 也走这里。 */
  symbols(q: SymbolsRequest): Promise<DataResult<FeedSymbolsResult>>;
  /** 24h 快照。 */
  tickers(q: TickersRequest): Promise<DataResult<FeedTickersResult>>;
  /** 标的元数据。 */
  symbolInfo(q: SymbolInfoRequest): Promise<DataResult<VenueSymbol>>;
  /** 开市窗口。 */
  calendar(q: CalendarRequest): Promise<DataResult<CalendarData>>;
  /** 冷段（湖）覆盖；不触发上游。 */
  coverage(q: CoverageRequest): Promise<DataResult<CoverageData>>;
  /** 走 Hub 订阅 bars；`signal` 取消即停。 */
  open(
    q: {
      readonly venue: string;
      readonly ticker: string;
      readonly market?: string;
      readonly timeframe: string;
      readonly workspace?: string;
      readonly session?: 'regular' | 'extended';
    },
    sink: TopicSink<unknown>,
    signal?: AbortSignal,
  ): Promise<DataResult<OpenData>>;
  /**
   * 记一次**路由层**的失败（400/405/参数错误）。
   *
   * 这些失败在 Router 之前就被 `routes.ts` 挡下了，没有经过 `counted()`，不记的话
   * `/health.errors` 会把「浏览器一直在发坏请求」答成 0。只累加，不做别的判断。
   */
  noteError(code: DataErrorCode): void;
  /** 命中计数的快照。 */
  stats(): RouterStats;
}

/** 构造参数。 */
export interface InvestRouterOptions {
  readonly directory: InvestDirectory;
  readonly feed: HostFeed;
  /** Hub 的订阅面；缺席时 `open()` 回 `not-covered`（这个部署没有推送）。 */
  readonly hub?: Pick<InvestHub, 'subscribe'>;
  /** 时钟（缺口计算要判断「未来还没到」）；缺省 `Date.now`。 */
  readonly now?: () => number;
  /** 装配侧共享的计数对象；不给时 Router 自己维护一份。 */
  readonly stats?: RouterStats;
  /** bars:history 场景仲裁器；缺省时不改旧行为（目录第一个候选）。 */
  readonly selection?: BarSelection;
  /** 按工作区读 bars 的排除项；缺省不排除。 */
  readonly workspace?: string;
  /**
   * 一次 1m 历史读成功后的旁路：让宿主确保这个标的的 1m watch（分时落盘）。
   * 缺省不启用（旧装配/测试）。
   */
  readonly watchIntraday?: (query: {
    readonly venue: string;
    readonly ticker: string;
    readonly market?: string;
    readonly type?: string;
    readonly workspace?: string;
  }) => void;
  /**
   * 单只报价：用 provider 的 `quote` 切面（与自选/订阅同一条上游）。
   *
   * 缺席、返回 undefined 或抛错时回落 `feed.tickers`（旧快照）。这是 `/router/quote`
   * 能覆盖大多数源的唯一方式 —— 声明 `quote` 切面的源远多于声明 `snapshot` 的源。
   */
  readonly quotes?: (
    target: {
      readonly venue: string;
      readonly ticker: string;
      readonly market?: string;
    },
    workspace?: string,
  ) => Promise<VenueTicker | undefined>;
}

/** 目录/快照/元数据/日历的读请求；都是 Router 的 unary 面。 */
export interface SymbolsRequest {
  readonly venue: string;
  readonly market?: MarketKey;
}
export interface TickersRequest {
  readonly venue: string;
}
export interface SymbolInfoRequest {
  readonly venue: string;
  /** 上游 ticker；HTTP 串入口可能带 `market:` 前缀。 */
  readonly ticker: string;
  /** 规范市场键；调用方已知身份时显式给，省掉从前缀再拆一次。 */
  readonly market?: string;
}
export interface CalendarRequest {
  readonly venue: string;
  readonly ticker: string;
  readonly from: number;
  readonly to: number;
  readonly session: 'regular' | 'extended';
}
export interface CalendarData {
  readonly windows: ReadonlyArray<readonly [number, number]>;
}

/** 一个失败信封。 */
function fail<T>(code: DataErrorCode, message: string): DataResult<T> {
  return { ok: false, code, message };
}

/**
 * 剥掉 ticker 上的市场前缀：`linear-usdt:BTCUSDT` → `{ ticker: 'BTCUSDT', market: 'linear-usdt' }`。
 *
 * `/data/:venue/bars` 的 `market` 参数是正路；这里留的是旧调用方与旧文档把市场
 * 写进 ticker 的兼容读法。`HostFeed`/provider 只认不带前缀的 ticker，而只认
 * venue 自己声明的市场键 —— 别的 `a:b` 写法原样留给 provider（币种对
 * `BTC/USDT` 之类不能被误剥）。
 */
function splitMarketPrefix(venue: Venue, ticker: string): { readonly ticker: string; readonly market?: MarketKey } {
  return splitTickerMarket(ticker, declaredMarketsOf(venue));
}

/** 选源结果：venue 对象（open 要用它的 caps）与已翻译的周期。 */
interface ResolvedSeries {
  readonly venue: Venue;
  readonly ticker: string;
  /** 显式市场（旧 venue id 迁移时由别名带出）；缺省由 ticker 唯一匹配。 */
  readonly market?: MarketKey;
  readonly timeframe: Timeframe;
  /** Vela 写法；旧图表/订阅边界仍按它取周期。 */
  readonly vela: string;
}

interface ResolvedTimeframe {
  readonly canonical: Timeframe;
  readonly vela: string;
}

/** 契约周期输入 → 规范写法 + HostFeed 的 Vela 写法。 */
function resolveTimeframe(timeframe: string): ResolvedTimeframe | undefined {
  const canonical = canonicalTimeframe(timeframe);
  if (canonical === undefined) return undefined;
  const vela = velaTimeframe(canonical);
  return vela === undefined ? undefined : { canonical, vela };
}

/**
 * 一次序列读取的选源。
 *
 * 结构化字段（`venue`+`ticker`）优先：给了就走 `directory.resolveHistoryRef`，
 * 不再把结构拼回 `VENUE:TICKER` 让目录拆一次；只有串入口（覆盖度、订阅、旧调用）
 * 才在边界解析一次。
 */
function resolveSeriesOf(
  directory: InvestDirectory,
  feed: HostFeed,
  target: SeriesTarget,
  timeframe: string,
): { ok: true; value: ResolvedSeries } | { ok: false; result: DataResult<never> } {
  const parsed = resolveTimeframe(timeframe);
  if (parsed === undefined) return { ok: false, result: fail('bad-args', `周期 ${timeframe} 不是合法的周期`) };
  const { canonical, vela } = parsed;
  const ref = structuredRefOf(target);
  if (ref === undefined) {
    return { ok: false, result: fail('bad-args', 'venue 与 ticker 必填') };
  }
  const ticker = ref.ticker;
  const resolution = directory.resolveHistoryRef(ref, vela);
  if (resolution.kind === 'no-venue') {
    /*
     * 交易所 Key 派生的源不在 manifest 目录里，但 HostFeed 认识它们（它们的
     * `Venue` 由 execution.adapter 生成）。这里回退到 feed 的只读 venue 表，
     * 否则 `/data/<exchange-source>/bars` 会在 Router 门面变成 404 —— 以前直连
     * HostFeed 的路径能取到数。
     */
    const wantedVenue = ref.venue;
    const venue = (feed.venues ?? [])
      .filter((one) => wantedVenue === undefined || one.id === wantedVenue)
      .find((one) => {
        // 与目录同一条：市场轴的冒号段不是 ticker；先剥再问 accepts。
        const split = splitMarketPrefix(one, ticker);
        return (one.accepts?.(split.ticker) ?? true) && one.timeframes.includes(vela);
      });
    if (venue === undefined) {
      return { ok: false, result: fail('not-covered', `没有覆盖 ${labelOf(ref)} 的 venue`) };
    }
    const split = splitMarketPrefix(venue, ticker);
    return {
      ok: true,
      value: {
        venue,
        ticker: split.ticker,
        ...(split.market === undefined ? {} : { market: split.market }),
        timeframe: canonical,
        vela,
      },
    };
  }
  if (resolution.kind === 'no-timeframe') {
    return {
      ok: false,
      result: fail('not-covered', `venue ${resolution.venue.id} 不支持周期 ${timeframe}`),
    };
  }
  // 显式市场键优先于 ticker 前缀，也优先于身份别名带出的市场。
  const split = splitMarketPrefix(resolution.venue, ticker);
  const market = ref.market ?? split.market;
  return {
    ok: true,
    value: {
      venue: resolution.venue,
      ticker: split.ticker,
      ...(market === undefined ? {} : { market }),
      timeframe: canonical,
      vela,
    },
  };
}

/** 参数校验；返回一句话表示哪一条不对。 */
function argsProblem(q: SeriesQuery): string | undefined {
  for (const [name, value] of [['from', q.from], ['to', q.to]] as const) {
    if (value !== undefined && !Number.isFinite(value)) return `${name} 必须是有限数`;
  }
  if (q.from !== undefined && q.to !== undefined && q.from > q.to) return 'from 必须不晚于 to';
  if (q.limit !== undefined && (!Number.isInteger(q.limit) || q.limit < 1)) {
    return 'limit 必须是正整数';
  }
  return undefined;
}

/** 各层计数 → 来源标签。 */
function sourceOf(sources: FeedSources | undefined): DataFrameSource {
  if (sources === undefined) return 'unknown';
  const lake = sources.lake > 0;
  const cache = sources.cache > 0;
  const upstream = sources.upstream > 0;
  const layers = (lake ? 1 : 0) + (cache ? 1 : 0) + (upstream ? 1 : 0);
  if (layers === 0) return 'unknown';
  if (layers > 1) return 'mixed';
  return lake ? 'cold' : cache ? 'hot' : 'upstream';
}

/**
 * 有效 `limit` 是否小于区间期望根数（即头部会被截断）。
 *
 * 有效 `limit` 不是调用方写的那个：没给时 HostFeed 用 DEFAULT_LIMIT，给了还要
 * 被 venue 的上限夹紧。截断是「只给了末尾几根」，不是「缺数据」。
 */
function truncatedByLimit(
  resolved: ResolvedSeries,
  q: Pick<SeriesQuery, 'from' | 'to' | 'limit'>,
  at: number,
): boolean {
  if (q.from === undefined || q.to === undefined) return false;
  const end = Math.min(q.to, at);
  if (end < q.from) return false;
  const expected = Math.floor((end - q.from) / timeframeMs(resolved.vela)) + 1;
  const capped = Math.min(MAX_LIMIT, resolved.venue.maxLimit > 0 ? resolved.venue.maxLimit : MAX_LIMIT);
  const effective = q.limit === undefined ? Math.min(DEFAULT_LIMIT, capped) : Math.min(q.limit, capped);
  return effective < expected;
}

/** 区间完整性判断的结果：要么给出缺口，要么显式说明「被 limit 截断，判不了」。 */
interface GapReport {
  readonly gaps?: readonly BarGap[];
  readonly truncated?: true;
}

/**
 * 按周期步长算 `[from, to]` 内的缺口。
 *
 * 只在两端都给了、而且 `limit` 没有主动截断时才断言完整性：`limit` 小于区间
 * 期望根数时，返回的头部本来就会被切掉，那不是「缺数据」。这时返回
 * `{ truncated: true }` 而不是裸 `undefined` —— 「判不了」必须是个明确的答案。
 * 未来时段也不算缺口 —— 没发生的那几根不是丢了。
 *
 * 有交易所日历时改按开市窗口算（周末/休市不是缺口）；`feed.calendar` 缺席或
 * 失败时退回纯时间轴口径。
 */
async function gapsOf(
  feed: HostFeed,
  resolved: ResolvedSeries,
  q: SeriesQuery,
  bars: readonly FeedBar[],
  at: number,
): Promise<GapReport> {
  if (q.from === undefined || q.to === undefined) return {};
  const end = Math.min(q.to, at);
  if (end < q.from) return {};
  const step = timeframeMs(resolved.vela);
  if (truncatedByLimit(resolved, q, at)) return { truncated: true };
  const times = bars
    .map((bar) => bar.time)
    .filter((time) => time >= q.from! && time <= end)
    .sort((left, right) => left - right);
  if (feed.calendar !== undefined) {
    try {
      const calendar = await feed.calendar(resolved.venue.id, resolved.ticker, {
        from: q.from,
        to: end,
        session: q.session ?? 'regular',
      });
      return { gaps: calendarGaps({ from: q.from, to: end }, calendar.windows, times, step) };
    } catch {
      // 日历拿不到就退回旧口径：宁可多报缺口，也不能把「不知道」说成完整。
    }
  }
  return { gaps: barGaps({ from: q.from, to: end }, times, step) };
}

/**
 * Hub 的 `StreamSpec` 需要 `family/contract`。取显式市场或投影里声明的**第一个**
 * 市场键读回身份；一个市场都没声明的注册项返回 undefined，由调用方拒绝，
 * 不按 venue id 猜交易所、也不把未知写成 `spot`。
 */
function seriesIdentityOf(
  venue: Venue,
  market?: MarketKey,
): { family: MarketFamily; contract?: ContractSpec } | undefined {
  const key = market
    ?? venue.caps?.stream?.markets?.[0]
    ?? venue.caps?.history?.markets?.[0]
    ?? venue.markets?.[0];
  return key === undefined ? undefined : marketOfKey(key);
}

/** 把一次读的错误折成数据面码表。 */
function errorOf<T>(error: unknown, what: string): DataResult<T> {
  if (error instanceof FeedError) return fail(error.code, error.message);
  /*
   * 湖的读面会拒绝过大的查询（`last`/候选文件/耗时/行数超限）。那是**调用方参数**
   * 的问题，不是上游坏了：折成 400 让调用方改小窗口，而不是折成 502 让它重试。
   */
  if (error instanceof Error && error.name === 'LakeRangeError') return fail('bad-args', error.message);
  if (error instanceof Error && error.name === 'AbortError') {
    return fail('cancelled', `读取 ${what} 被取消`);
  }
  return fail('upstream-error', describeError(error));
}

/**
 * 造一个 Router。
 * @param options - 合并目录、行情缓存、可选的 Hub 与计数。
 * @returns Router 面。
 */
export function createInvestRouter(options: InvestRouterOptions): InvestRouter {
  const { directory, feed, hub } = options;
  const now = options.now ?? Date.now;
  const stats = options.stats ?? createRouterStats();
  /** 只有测试替身没有 `feed.fly` 时才用的兜底账本；生产走 HostFeed 那一本。 */
  const fallbackFlights = createFlightLedger();

  const barsOf = (resolved: ResolvedSeries, q: SeriesQuery): Promise<FeedResult> =>
    feed.bars({
      venue: resolved.venue.id,
      ticker: resolved.ticker,
      ...(resolved.market === undefined ? {} : { market: resolved.market }),
      ...(q.type === undefined ? {} : { type: q.type }),
      timeframe: resolved.vela,
      ...(q.from === undefined ? {} : { from: q.from }),
      ...(q.to === undefined ? {} : { to: q.to }),
      ...(q.limit === undefined ? {} : { limit: q.limit }),
      session: q.session ?? 'regular',
      ...(q.partial === true ? { partial: true } : {}),
    });

  /** bars 的订阅/粘滞主题：同一标的同一周期共享一个现任，按工作区分开。 */
  const barsTopicOf = (q: SeriesQuery, timeframe: string): string =>
    ['bars:history', labelOf(q), timeframe, options.workspace ?? ''].join('\u0000');

  /** 尝试候选；湖/缓存命中不记账，只有上游尝试才记。失败返回错误给调用方折信封。 */
  const tryBars = async (
    candidates: readonly ResolvedSeries[],
    q: SeriesQuery,
  ): Promise<
    | { readonly ok: true; readonly resolved: ResolvedSeries; readonly result: FeedResult }
    | { readonly ok: false; readonly error: unknown }
  > => {
    const plane = barsSceneOf(barPlaneKeyOf(candidates[0]?.market, candidates[0]?.venue.caps));
    const ordered = orderBarCandidates(candidates, options.selection, {
      topic: barsTopicOf(q, candidates[0]?.timeframe ?? q.timeframe),
      plane,
      ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
    });
    const budget = plane.budgetMs ?? 5_000;
    const overall = now();
    // 没有仲裁器 = 旧行为：只问目录第一个，不回退。
    const limit = options.selection === undefined ? 1 : 2;
    let lastError: unknown;
    for (let index = 0; index < ordered.length && index < limit; index += 1) {
      const resolved = ordered[index]!;
      const started = now();
      try {
        const result = await barsOf(resolved, q);
        const at = now();
        const sources = result.sources;
        if (sources !== undefined) {
          if (sources.lake > 0) stats.hitLake += 1;
          if (sources.cache > 0) stats.hitCache += 1;
          if (sources.upstream > 0) stats.upstream += 1;
        }
        if (attemptedUpstream(result)) {
          noteBarAttempt(
            plane,
            resolved.venue.id,
            barSample(started, at, 'ok', undefined, result.stale === true),
            options.selection,
          );
        }
        noteBarIncumbent(barsTopicOf(q, resolved.timeframe), resolved.venue.id, options.selection);
        if (index > 0) {
          const from = ordered[0]!.venue.id;
          const code = lastError instanceof FeedError ? lastError.code : 'upstream-error';
          options.selection?.failover?.(plane.id, from, resolved.venue.id, code);
        }
        return { ok: true, resolved, result };
      } catch (error) {
        const at = now();
        const code = error instanceof FeedError ? error.code : 'upstream-error';
        if (code !== 'cancelled' && code !== 'not-covered' && code !== 'bad-args') {
          noteBarAttempt(plane, resolved.venue.id, barSample(started, at, 'error', code), options.selection);
        }
        lastError = error;
        const elapsed = at - overall;
        if (
          index >= ordered.length - 1
          || !retryableBarError(code)
          || elapsed + SCENE_MIN_ATTEMPT_MS > budget
        ) break;
      }
    }
    return { ok: false, error: lastError };
  };

  const read = async (candidates: readonly ResolvedSeries[], q: SeriesQuery): Promise<DataResult<DataFrame>> => {
    try {
      const attempt = await tryBars(candidates, q);
      if (!attempt.ok) return errorOf(attempt.error, labelOf(q));
      const { resolved, result } = attempt;
      const sources = result.sources;
      if (result.bars.length === 0) {
        return fail(
          'not-covered',
          `${resolved.venue.id}:${resolved.ticker} 在 ${resolved.timeframe} 上没有可用的 bar`,
        );
      }
      const at = now();
      const report = await gapsOf(feed, resolved, q, result.bars, at);
      const gaps = report.gaps;
      const truncated = report.truncated === true;
      const stale = result.stale === true || (gaps !== undefined && gaps.length > 0);
      return {
        ok: true,
        data: {
          venue: resolved.venue.id,
          ticker: resolved.ticker,
          timeframe: resolved.timeframe,
          bars: result.bars,
          source: sourceOf(sources),
          ...(stale ? { stale: true as const } : {}),
          ...(truncated ? { truncated: true as const } : {}),
          ...(q.partial === true ? { partial: true as const } : {}),
          ...(gaps === undefined || gaps.length === 0 ? {} : { gaps }),
        },
        asOf: result.asOf,
        ...(stale ? { stale: true as const } : {}),
      };
    } catch (error) {
      return errorOf(error, labelOf(q));
    }
  };

  /** 单飞键：缺省 session 与显式 regular 是同一张盘、同一份缓存，必须是同一架飞机。 */
  const flightKeyOf = (resolved: ResolvedSeries, q: SeriesQuery): string => [
    resolved.venue.id,
    resolved.ticker,
    resolved.market ?? '',
    resolved.timeframe,
    q.from ?? '',
    q.to ?? '',
    q.limit ?? '',
    q.session ?? 'regular',
    // 先画后补的那一帧与随后的修正读是两个答案，不能搭同一架飞机。
    q.partial === true ? 'partial' : '',
  ].join('\u0000');

  const queryOf = async (q: SeriesQuery): Promise<DataResult<DataFrame>> => {
    const checked = resolveSeriesCandidates(directory, feed, q, q.timeframe);
    if (!checked.ok) return checked.result;
    const problem = argsProblem(q);
    if (problem !== undefined) return fail('bad-args', problem);
    const candidates = checked.value;
    const key = flightKeyOf(candidates[0]!, q);
    /*
     * 单飞并进 HostFeed 的账本：同一窗口可能在 Router、盯盘、自选里各被读一次，
     * 各记一本就等于没去重。`joined` 才是「这次搭了车」的唯一判据。
     */
    const flight = feed.fly?.(`router\u0000${key}`, () => read(candidates, q))
      ?? fallbackFlights.run(`router\u0000${key}`, () => read(candidates, q));
    if (flight.joined) stats.singleFlight += 1;
    return flight.promise;
  };

  /**
   * history 的实际读取。
   *
   * 形状保持 M2（空数组也是成功、不带 `source/gaps`）：`/router/history` 是图表
   * 已经在消费的既有契约。`truncated` 与 query 同一判据，是「这段被 limit 截断」
   * 的显式标记 —— 少了它，调用方只能靠 bar 数猜自己是不是该往前翻页。
   * 命中计数与 query 同口径：`/health` 的命中率不能被「哪条路径读的」左右。
   */
  const readHistory = async (
    candidates: readonly ResolvedSeries[],
    q: HistoryRequest,
  ): Promise<DataResult<HistoryData>> => {
    try {
      const attempt = await tryBars(candidates, q);
      if (!attempt.ok) return errorOf(attempt.error, labelOf(q));
      const { resolved, result } = attempt;
      if (resolved.timeframe === '1m') {
        try {
          options.watchIntraday?.({
            venue: resolved.venue.id,
            ticker: resolved.ticker,
            ...(resolved.market === undefined ? {} : { market: resolved.market }),
            ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
          });
        } catch {
          // watch 是旁路：它失败不影响这次读。
        }
      }
      const truncated = truncatedByLimit(resolved, q, now());
      return {
        ok: true,
        data: {
          venue: resolved.venue.id,
          bars: result.bars,
          ...(truncated ? { truncated: true as const } : {}),
          ...(q.partial === true ? { partial: true as const } : {}),
        },
        asOf: result.asOf,
        ...(result.stale === true ? { stale: true as const } : {}),
      };
    } catch (error) {
      return errorOf(error, labelOf(q));
    }
  };

  const historyOf = async (q: HistoryRequest): Promise<DataResult<HistoryData>> => {
    const checked = resolveSeriesCandidates(directory, feed, q, q.timeframe);
    if (!checked.ok) return checked.result;
    /*
     * 与 query 同一份参数校验：`from > to`、`limit < 1` 在 `/router/query` 是 400，
     * 在 `/router/history` 不能变成 200（图表与 /data 门面走的正是后者）。
     */
    const problem = argsProblem(q);
    if (problem !== undefined) return fail('bad-args', problem);
    const candidates = checked.value;
    /*
     * 独立命名空间：history 的载荷（没有 source/gaps、空数组也是成功）与 query
     * 不同，两者不能搭同一架飞机。并发调用相同的 history 参数仍然只打一次上游。
     */
    const key = `router:history\u0000${flightKeyOf(candidates[0]!, q)}`;
    const flight = feed.fly?.(key, () => readHistory(candidates, q))
      ?? fallbackFlights.run(key, () => readHistory(candidates, q));
    if (flight.joined) stats.singleFlight += 1;
    return flight.promise;
  };

  // `noteError` 只在公开面出现（路由层直接调）；`api` 是实现面。
  const api: Omit<InvestRouter, 'noteError'> = {
    history: historyOf,

    query: queryOf,

    async symbols(q) {
      try {
        const result = await feed.symbols(q.venue);
        const symbols = q.market === undefined
          ? result.symbols
          : result.symbols.filter((row) => row.market === q.market);
        if (q.market !== undefined && symbols.length === 0) {
          return fail('not-covered', `venue ${q.venue} 没有市场 '${q.market}' 的标的`);
        }
        return { ok: true, data: { symbols: [...symbols], asOf: result.asOf }, asOf: result.asOf };
      } catch (error) {
        return errorOf(error, `${q.venue} 的目录`);
      }
    },

    async tickers(q) {
      if (feed.tickers === undefined) {
        return fail('not-covered', `venue ${q.venue} 没有 24 小时快照`);
      }
      try {
        const snapshot = await feed.tickers(q.venue);
        return { ok: true, data: snapshot, asOf: snapshot.asOf };
      } catch (error) {
        return errorOf(error, `${q.venue} 的快照`);
      }
    },

    async symbolInfo(q) {
      if (feed.symbolInfo === undefined) {
        return fail('not-covered', `venue ${q.venue} 没有标的元数据`);
      }
      /*
       * 市场轴与 `/bars` 同一条规则：调用方给了就用它，否则从 ticker 前缀里剥
       * （只认该 venue 声明的市场键）。带着市场段去问宿主，等于把 `stock:000002`
       * 当成一个 ticker，目录里永远查不到。
       */
      const venue = (feed.venues ?? []).find((one) => one.id === q.venue);
      const split = venue === undefined
        ? { ticker: q.ticker }
        : splitMarketPrefix(venue, q.ticker);
      const explicit = q.market?.trim() ?? '';
      const market = explicit === '' ? split.market : explicit;
      try {
        return {
          ok: true,
          data: await feed.symbolInfo(q.venue, split.ticker, market),
          asOf: now(),
        };
      } catch (error) {
        return errorOf(error, `${q.venue}:${q.ticker} 的元数据`);
      }
    },

    async calendar(q) {
      if (feed.calendar === undefined) {
        return fail('not-covered', `venue ${q.venue} 没有开市日历`);
      }
      try {
        const range: { from: number; to: number; session: 'regular' | 'extended' } = {
          from: q.from, to: q.to, session: q.session,
        };
        return { ok: true, data: await feed.calendar(q.venue, q.ticker, range), asOf: now() };
      } catch (error) {
        return errorOf(error, `${q.venue}:${q.ticker} 的日历`);
      }
    },

    async coverage(q) {
      const checked = resolveSeriesOf(directory, feed, q, q.timeframe);
      if (!checked.ok) return checked.result;
      if (!Number.isFinite(q.from) || !Number.isFinite(q.to)) {
        return fail('bad-args', 'from 与 to 必填，且必须是有限数');
      }
      if (q.from > q.to) return fail('bad-args', 'from 必须不晚于 to');
      const resolved = checked.value;
      try {
        const reader = feed.coverage;
        if (reader === undefined) {
          // 没有冷段读面 = 冷段覆盖为零。这不是「未知的成功」，也不能假装完整。
          return {
            ok: true,
            data: { complete: false, bars: 0, gaps: [{ from: q.from, to: q.to }] },
            asOf: now(),
          };
        }
        const covered = await reader.call(feed, {
          venue: resolved.venue.id,
          ticker: resolved.ticker,
          ...(resolved.market === undefined ? {} : { market: resolved.market }),
          timeframe: resolved.vela,
          from: q.from,
          to: q.to,
        });
        return { ok: true, data: covered, asOf: now() };
      } catch (error) {
        return errorOf(error, resolved.ticker);
      }
    },

    async open(q, sink, signal) {
      // 写成函数而不是直读：`await` 之后 `signal.aborted` 可能被外部改掉，
      // TS 的控制流收窄只认第一个检查点。
      const aborted = (): boolean => signal?.aborted === true;
      const label = `${q.venue}:${q.ticker}`;
      if (aborted()) return fail('cancelled', `订阅 ${label} 已被取消`);
      const checked = resolveSeriesOf(directory, feed, q, q.timeframe);
      if (!checked.ok) return checked.result;
      if (hub === undefined) {
        return fail('not-covered', `这个部署没有接 Hub，无法订阅 ${label}`);
      }
      const resolved = checked.value;
      const identity = seriesIdentityOf(resolved.venue, resolved.market);
      if (identity === undefined) {
        return fail('bad-args', `venue ${resolved.venue.id} 没有声明市场，无法订阅 ${label}`);
      }
      const series: SeriesKey = {
        venue: resolved.venue.id,
        ...identity,
        symbol: resolved.ticker,
        timeframe: resolved.timeframe,
      };
      try {
        const subscription = await hub.subscribe(
          resolved.venue.id,
          {
            series,
            channel: 'bars',
            ...(q.workspace === undefined ? {} : { workspace: q.workspace }),
            ...(q.session === undefined ? {} : { session: q.session }),
          },
          sink,
        );
        if (aborted()) {
          subscription.stop();
          return fail('cancelled', `订阅 ${label} 已被取消`);
        }
        let active = true;
        let stop: () => void = () => { /* 先占位，下面的赋值不会晚于任何调用 */ };
        const onAbort = (): void => { stop(); };
        stop = () => {
          if (!active) return;
          active = false;
          signal?.removeEventListener('abort', onAbort);
          subscription.stop();
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        return { ok: true, data: { stop }, asOf: now() };
      } catch (error) {
        return errorOf(error, resolved.ticker);
      }
    },

    stats() {
      return { ...stats };
    },

    async quote(q) {
      const ref = structuredRefOf(q);
      if (ref === undefined) return fail('bad-args', 'venue + ticker 必填');
      const label = `${ref.venue}:${ref.ticker}`;
      const resolution = directory.resolveQuoteRef(ref);
      if (resolution.kind === 'no-venue') {
        return fail('not-covered', `没有覆盖 ${label} 的 venue`);
      }
      const symbol = ref.ticker;
      const market = ref.market;
      /*
       * 先问 `quote` 切面：声明它的源远多于声明 `snapshot` 的源（腾讯、东财、新浪、
       * ccxt、finnhub…都只有 quote）。返回 undefined/抛错才回落到旧快照。
       */
      try {
        const viaQuote = await options.quotes?.({
          venue: resolution.venue.id,
          ticker: symbol,
          ...(market === undefined ? {} : { market }),
        }, options.workspace);
        if (viaQuote !== undefined) {
          return { ok: true, data: { venue: resolution.venue.id, ticker: viaQuote }, asOf: now() };
        }
      } catch {
        // 切面失败按「没有报价」处理；下一段会给出可读的 not-covered/upstream-error。
      }
      if (feed.tickers === undefined) {
        return fail('not-covered', `venue ${resolution.venue.id} 没有报价能力`);
      }
      try {
        const snapshot = await feed.tickers(resolution.venue.id);
        const ticker = snapshot.tickers.find((one) => one.ticker === symbol);
        if (ticker === undefined) {
          return fail('not-covered', `${resolution.venue.id} 的快照里没有 ${symbol}`);
        }
        return { ok: true, data: { venue: resolution.venue.id, ticker }, asOf: snapshot.asOf };
      } catch (error) {
        if (error instanceof FeedError) return fail(error.code, error.message);
        if (error instanceof Error && error.name === 'AbortError') {
          return fail('cancelled', `读取 ${label} 的报价被取消`);
        }
        return fail('upstream-error', describeError(error));
      }
    },

    async catalog(q = {}) {
      const venues = directory.resolveCatalog(q.venue, q.market?.trim());
      if (venues.length === 0) {
        return fail('not-covered', q.venue === undefined
          ? '没有能枚举标的的 venue'
          : `venue ${q.venue} 不存在或不能枚举标的`);
      }
      const market = q.market?.trim();
      const used: string[] = [];
      const seen = new Set<string>();
      const rows: VenueSymbol[] = [];
      const failures: CatalogFailure[] = [];
      for (const venue of venues) {
        try {
          const result = await feed.symbols(venue.id);
          const covered = market === undefined
            ? result.symbols
            : result.symbols.filter((row) => row.market === market);
          if (market !== undefined && covered.length === 0) continue;
          used.push(venue.id);
          for (const row of covered) {
            if (seen.has(row.ticker)) continue;
            seen.add(row.ticker);
            rows.push(row);
          }
        } catch (error) {
          /*
           * 一个源坏了只降级那一个（I-08）：目录是「能搜到什么」的答案，
           * 让一个源的 502 把整次搜索结果变成错误，会把本来能用的源一起藏起来。
           */
          if (error instanceof Error && error.name === 'AbortError') {
            return fail('cancelled', `读取 ${venue.id} 的标的目录被取消`);
          }
          failures.push({
            venue: venue.id,
            code: error instanceof FeedError ? error.code : 'upstream-error',
            message: describeError(error),
          });
        }
      }
      if (used.length === 0 && failures.length > 0) {
        const first = failures[0]!;
        return fail(first.code, first.message);
      }
      if (market !== undefined && rows.length === 0) {
        return fail('not-covered', `没有 venue 覆盖市场 '${market}'`);
      }
      return {
        ok: true,
        data: { venues: used, rows, ...(failures.length === 0 ? {} : { failures }) },
        asOf: Date.now(),
      };
    },
  };

  /**
   * 失败按码表计数后原样返回。
   *
   * 放在公开方法边界而不是每个 `fail()` 调用点：新增一条失败分支时不会因为忘记
   * 计数而让 `/health.errors` 悄悄少一类。`stale` 是载荷标记，不是失败，不在这里。
   */
  const counted = async <T>(work: Promise<DataResult<T>>): Promise<DataResult<T>> => {
    const result = await work;
    if (!result.ok) stats.errors[result.code] = (stats.errors[result.code] ?? 0) + 1;
    return result;
  };

  return {
    history: (q) => counted(api.history(q)),
    catalog: (q) => counted(api.catalog(q)),
    quote: (q) => counted(api.quote(q)),
    query: (q) => counted(api.query(q)),
    symbols: (q) => counted(api.symbols(q)),
    tickers: (q) => counted(api.tickers(q)),
    symbolInfo: (q) => counted(api.symbolInfo(q)),
    calendar: (q) => counted(api.calendar(q)),
    coverage: (q) => counted(api.coverage(q)),
    open: (q, sink, signal) => counted(api.open(q, sink, signal)),
    noteError(code) {
      stats.errors[code] = (stats.errors[code] ?? 0) + 1;
    },
    stats: () => ({ ...stats, errors: { ...stats.errors } }),
  };
}
