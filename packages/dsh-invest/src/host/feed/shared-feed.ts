// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 共享行情面:所有消费者(图表、自选、盯盘、agent)共用的那一条读路径。
 *
 * 它解决的是一条实测出来的浪费:同一个序列在 5 秒里被读了四五遍 —— 图表一次、自选
 * 报价两次、盯盘补历史一次 —— 每一遍都打一次上游,每一遍都在慢链路上超时,然后
 * 下一轮 5 秒再来一遍。这一层把「一份数据」收成一次读:
 *
 *  1. **内存**里新鲜就够了(`ttlMs`,默认 5 秒;调用方可以用 `query.ttlMs` 要更长)。
 *  2. **实时尾巴**:注册表里已有这个序列的推送且够新 → 那根 bar 不用 REST。
 *  3. **行情湖**:窗口整段已收盘 → 直接读盘(湖里那份是共享的,不是这条读的私有缓存);
 *     盘上没有要的周期时，由更细的那条在本地聚合（见 `aggregate.ts`）。
 *  4. 都没有才**打一次上游**,单飞,失败进几秒的负缓存。
 *  5. 成功之后把**已收盘**的 bar 写回湖:下一轮同一条序列就有盘可读。
 *
 * 三条边界:
 *  1. 湖不可用 / venue 没声明 `lake` / 读盘失败 → 原样走上游(旧行为),界面不许变空。
 *  2. **形成中的那根永不写湖**:湖只存收盘 bar,半根写进去会变成一根长不大的蜡烛,
 *     第二天的「前收」也会跟着错。
 *  3. 目录(`symbols`/`symbolInfo`)不在这里管:它的缓存与落盘在 `HostFeed` 内部
 *     (见 Task 4),这一层只做透传,免得两份缓存各说各话。
 *
 * @module dsh-invest/host/feed/shared-feed
 */

import type {
  FeedBar,
  FeedQuery,
  FeedResult,
  FeedSources,
  HostFeed,
  VenueSymbol,
} from './index.ts';
import { DEFAULT_LIMIT, FeedError, MAX_LIMIT, timeframeMs } from './index.ts';
import type { Flight } from './flight.ts';
import { barGaps, calendarGaps, type BarGap } from './gaps.ts';
import { aggregateBars, durationOf, selectAggregatedWindow } from './aggregate.ts';
import { AGGREGATION_TIMEFRAMES } from '../../shared/invest/timeframe.ts';
import type { LiveRegistry } from './live-registry.ts';
import { lakeStats, type FeedSource } from './lake-stats.ts';
import type { Venue } from './venues.ts';
import type { RangeSpec } from '../../shared/market/series.ts';
import type { EpochMs } from '../../shared/market/time.ts';
import type { Bar as LakeBar, SeriesKey } from '../lake/types.ts';

/** 共享层真正用到的那一面湖(其余方法留在 `InvestLake` 上)。 */
export interface LakeReaderLike {
  readSeries(key: SeriesKey, range: RangeSpec): Promise<readonly LakeBar[]>;
  ensure(
    key: SeriesKey,
    range: { from: number; to: number },
    options?: { backfill?: boolean },
  ): Promise<{ complete: boolean; missing: readonly unknown[] }>;
  coverage(key: SeriesKey): Promise<unknown>;
  /** 写一批 bar(已收盘的);湖没接上时这里是 undefined。 */
  record?(key: SeriesKey, bars: readonly LakeBar[]): Promise<void>;
  /** 读一下就订阅(Task 10);`sinceMs` 是这次读的窗口起点（绝对时间戳）；没有它也行。 */
  touch?(key: SeriesKey, sinceMs: number): Promise<void>;
  /**
   * 湖市场是否支持这条序列（kind × tf）。
   *
   * 图表读与湖能存的能力是两份声明：腾讯日线源可以直接读 1m，但它的湖驱动只
   * 归档日线。没有这个判据时，一次 1m 图读会先白读一次湖，再给湖排一条永远
   * blocked 的 1m 回填。旧读面没有这个方法时按 true 处理（fail open，保留原行为）。
   */
  supportsSeries?(key: SeriesKey): boolean;
  /** 湖里的标的目录(目录与 K 线同一个来源);没有它也行。 */
  instruments?(
    venue: string,
    marketType?: string,
  ): Promise<readonly {
    symbol: string; marketType: string; status: string;
    /** 展示名;缺省时上层退回 symbol。 */
    name?: string;
    tickSize?: number;
  }[] | undefined>;
}

/** 构造参数。 */
export interface SharedFeedOptions {
  /** 内层 feed:真正打上游的那一个(带自己的 LRU 与落盘回退)。 */
  readonly inner: HostFeed;
  /** 湖的读取器;返回 undefined 表示这次部署没有湖。 */
  readonly lake?: () => LakeReaderLike | undefined;
  /** 实时订阅注册表;有它就能省掉「只取最后一根」的那些 REST。 */
  readonly live?: () => LiveRegistry | undefined;
  /** 这条共享面所属的工作区根(实时订阅的键里要它)。 */
  readonly root?: string;
  readonly now?: () => number;
  /** 内存新鲜期;缺省 5 秒。 */
  readonly ttlMs?: number;
  /** 上游失败后的负缓存;缺省 5 秒。 */
  readonly negativeTtlMs?: number;
  /** 内存窗口条数上限;缺省 512。压住「每次查询一个新窗口」的长期常驻。 */
  readonly maxWindows?: number;
  /** 负缓存条数上限;缺省 256。 */
  readonly maxFailures?: number;
  readonly warn?: (message: string) => void;
}

const DEFAULT_TTL_MS = 5_000;
const DEFAULT_NEGATIVE_TTL_MS = 5_000;

/** 湖里为这次读要取的那条序列；`aggregate` 是取完之后要折成的目标周期。 */
interface LakeSource {
  readonly key: SeriesKey;
  readonly aggregate?: string;
}
/** 两份内存表的上限：行情读的窗口是「标的 × 区间 × 周期」，不封顶就会一直涨。 */
const DEFAULT_MAX_WINDOWS = 512;
const DEFAULT_MAX_FAILURES = 256;
/**
 * 只用实时尾巴回答的 `limit` 上限。
 *
 * `limit: 2` 是「给我最后一根」的意思(轮询回退、自选报价、盯盘喂价都是这个形状);
 * 更大的窗口要的是历史,不能拿一根 bar 交差。
 */
const LIVE_TAIL_MAX_LIMIT = 3;
/**
 * 线上读的窗口复用上限（毫秒）。
 *
 * paper 撮合要的是「现在」的价格；共享层默认 5 秒的窗口缓存对图表足够，对成交
 * 价就是一份旧价。线上读只复用 1 秒——同一次下单里的多次取价仍能合并，而
 * 下一轮 tick 不会拿着上一轮的价去撮合。
 */
const ONLINE_TTL_MS = 1_000;

interface CachedWindow {
  readonly bars: FeedBar[];
  readonly asOf: number;
  readonly at: number;
  /**
   * 这份窗口是「上游补取失败、只剩盘上数据」时算出来的。
   *
   * 命中时必须原样带回去：`stale` 是**数据有多旧**的答案，不是第一次读的瞬时状态。
   * 丢掉它会让 5 秒内的第二次读把「旧数据」答成「新鲜数据」。
   */
  readonly stale?: true;
}

/**
 * 造共享行情面。
 * @param options - 内层 feed、湖、实时注册表与时间参数。
 * @returns 与内层同形的 `HostFeed`。
 */
export function createSharedFeed(options: SharedFeedOptions): HostFeed {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const negativeTtlMs = options.negativeTtlMs ?? DEFAULT_NEGATIVE_TTL_MS;
  const root = options.root ?? '';
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const windows = new Map<string, CachedWindow>();
  /** 失败负缓存:存**错误本身**(不是一句话),重抛时调用方还看得见 FeedError 的码。 */
  const failures = new Map<string, { at: number; error: FeedError }>();
  const maxWindows = Math.max(1, options.maxWindows ?? DEFAULT_MAX_WINDOWS);
  const maxFailures = Math.max(1, options.maxFailures ?? DEFAULT_MAX_FAILURES);

  /**
   * 写入有界表：命中时先删再插（LRU），超上限时淘汰最旧的那条。
   *
   * 不封顶的话，一个长时间开着的页面会为每个 `(标的, 区间, 周期)` 留一份窗口，
   * 而其中绝大多数再也不会被读到。
   */
  const remember = <V>(map: Map<string, V>, key: string, value: V, capacity: number): void => {
    map.delete(key);
    map.set(key, value);
    while (map.size > capacity) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  };
  const venueOf = (venueId: string): Venue | undefined =>
    options.inner.venues?.find((venue) => venue.id === venueId);

  /** 一次读的窗口与稳定键(没给 `to` 时按周期对齐,同一根 bar 内共享)。 */
  function windowOf(query: FeedQuery): { from: number; to: number; limit: number; key: string } {
    const at = now();
    const tfMs = timeframeMs(query.timeframe);
    /*
     * 窗口不能比**一个上游页**更大。
     *
     * 交易所一次只回 `venue.maxLimit` 根（Binance 1000），而请求里同时带
     * startTime/endTime 时它回的是**窗口最早**的那一页。窗口若按调用方的
     * 5000 算（Vela 的向后补历史会这么要），拿回来的就是 5000 根里最老的
     * 1000 根 —— 远离 `to`，接不上当前图，还会让补洞按 5000 根去扫。
     * 夹到 venue 上限后，「一页 = 这个窗口」，回源一次就够。
     */
    const venueCap = venueOf(query.venue)?.maxLimit ?? MAX_LIMIT;
    const limit = Math.max(1, Math.min(MAX_LIMIT, venueCap, Math.floor(query.limit ?? DEFAULT_LIMIT)));
    // 没给 to:对齐到「这一根结束」,否则每一毫秒都是新窗口,缓存永远命中不了。
    const to = query.to ?? Math.floor(at / tfMs) * tfMs + tfMs;
    const from = query.from ?? to - limit * tfMs;
    const key = [
      query.venue,
      query.market ?? '',
      query.ticker,
      query.timeframe,
      from,
      to,
      limit,
      query.session ?? 'regular',
      // 线上窗口与湖窗口是两份答案；共用一个键会让线上读命中湖上那份。
      query.online === true ? 'online' : '',
    ].join('\u0000');
    return { from, to, limit, key };
  }

  /**
   * 一次读该落哪条湖序列。
   *
   * 优先用查询自带的市场键（多市场 venue 的唯一可靠判据）；没有时先按**规范**
   * ticker 判，再按上游写法兜底 —— 上游写法可能已经丢掉永续的 `:USDT` 段。
   */
  function lakeTargetOf(
    map: NonNullable<Venue['lake']>,
    query: FeedQuery,
    symbol: string,
  ): { readonly venue: string; readonly marketType: string } | undefined {
    const byMarket = query.market === undefined ? undefined : map.markets?.[query.market];
    if (byMarket !== undefined) return byMarket;
    if (map.marketOf === undefined) return { venue: map.venue, marketType: map.marketType };
    return map.marketOf(query.ticker) ?? map.marketOf(symbol);
  }

  /** venue 在湖里的序列键;没声明映射或不支持这个周期就 undefined。 */
  function lakeKeyOf(venue: Venue | undefined, query: FeedQuery): SeriesKey | undefined {
    const map = venue?.lake;
    if (map === undefined || venue === undefined) return undefined;
    const tf = map.timeframe(query.timeframe);
    if (tf === undefined) return undefined;
    const symbol = map.ticker(query.ticker);
    const target = lakeTargetOf(map, query, symbol);
    if (target === undefined) return undefined;
    return {
      venue: target.venue,
      marketType: target.marketType,
      symbol,
      kind: 'trade',
      tf,
    } as SeriesKey;
  }

  /**
   * 这次读该从湖里取哪条序列。
   *
   * 优先同周期。盘上没有这条序列时，找一条**比它细**、湖里真的有的序列，读完
   * 在本地聚合。候选按周期从粗到细挑：读 1h 比读 1m 少两个数量级。
   *
   * 有交易时段的市场不做日内聚合：交易所的 60 分线从 09:30 起算，按整点切桶
   * 会切出 09:00–10:00 这种前半根。日/周/月是日历桶，不受时段起点影响。
   * @param venue - 注册的 venue（湖映射从它读）。
   * @param query - 原始读请求。
   * @param reader - 当前的湖读取器；没有湖时只回答同周期映射。
   * @returns 湖序列与聚合目标；本地回答不了时 undefined。
   */
  function lakeSourceOf(
    venue: Venue | undefined,
    query: FeedQuery,
    reader: LakeReaderLike | undefined,
  ): LakeSource | undefined {
    const map = venue?.lake;
    if (map === undefined || venue === undefined) return undefined;
    const symbol = map.ticker(query.ticker);
    const target = lakeTargetOf(map, query, symbol);
    if (target === undefined) return undefined;
    const keyOf = (tf: string): SeriesKey =>
      ({ venue: target.venue, marketType: target.marketType, symbol, kind: 'trade', tf } as SeriesKey);
    const usable = (key: SeriesKey): boolean => reader?.supportsSeries?.(key) !== false;

    const direct = map.timeframe(query.timeframe);
    if (direct !== undefined) {
      const key = keyOf(direct);
      if (usable(key)) return { key };
    }

    const targetMs = durationOf(query.timeframe);
    if (targetMs === undefined) return undefined;
    const calendar = query.timeframe === 'D' || query.timeframe === 'W' || query.timeframe === 'M' || query.timeframe === 'Y';
    // 有交易时段的市场只做日历聚合（见函数注释）。
    if (!calendar && venue?.clock !== undefined) return undefined;
    const candidates = new Set([...AGGREGATION_TIMEFRAMES, ...venue.timeframes]);
    const ordered = [...candidates]
      .map((tf) => ({ tf, ms: durationOf(tf) }))
      .filter((candidate): candidate is { tf: string; ms: number } => candidate.ms !== undefined
        && candidate.ms < targetMs
        && (calendar || targetMs % candidate.ms === 0))
      .sort((left, right) => right.ms - left.ms);
    for (const candidate of ordered) {
      const tf = map.timeframe(candidate.tf);
      if (tf === undefined) continue;
      const key = keyOf(tf);
      if (!usable(key)) continue;
      return { key, aggregate: query.timeframe };
    }
    return undefined;
  }

  /** 计数是旁路:它抛错不该把一次读打断。 */
  const count = (source: FeedSource): void => {
    try { lakeStats().record(source); } catch { /* 忽略 */ }
  };
  const countGap = (bars: number): void => {
    try { lakeStats().recordGap(bars); } catch { /* 忽略 */ }
  };

  /*
   * 内层结果没带 `sources` 时按「全部来自上游」计：这一层只知道它把请求转给了
   * 内层，而内层没埋点说明它没有更细的归属。宁可多说一次上游，也不把归属猜成
   * 缓存 —— 后者会让 `/health` 的命中率看起来比实际好。
   */
  const sourcesOf = (result: FeedResult): FeedSources =>
    result.sources ?? { lake: 0, cache: 0, upstream: result.bars.length };

  const addSources = (left: FeedSources, right: FeedSources): FeedSources => ({
    lake: left.lake + right.lake,
    cache: left.cache + right.cache,
    upstream: left.upstream + right.upstream,
  });

  const toFeedBar = (bar: LakeBar): FeedBar => ({
    time: bar.eventTime,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.amount === undefined ? {} : { quoteVolume: bar.amount }),
  });

  /** 按时间合并、后者覆盖同刻、升序。 */
  function mergeBars(base: readonly FeedBar[], extra: readonly FeedBar[], limit: number): FeedBar[] {
    const byTime = new Map<number, FeedBar>();
    for (const bar of base) byTime.set(bar.time, bar);
    for (const bar of extra) byTime.set(bar.time, bar);
    const merged = [...byTime.values()].sort((left, right) => left.time - right.time);
    return merged.length > limit ? merged.slice(-limit) : merged;
  }

  /**
   * `[from, to]` 内按周期算出的全部缺口。
   *
   * 有交易所日历时按开市窗口算（周末/休市不是缺口，不能每个周末都回源一次）；
   * 日历拿不到就退回纯时间轴 —— 宁可多补一次，也不能把洞当成连续数据。
   * @param query - 原始读请求（日历要知道是哪个标的的哪个时段）。
   * @param from - 窗口起点（闭）。
   * @param to - 窗口终点（闭）。
   * @param times - 已有记录的升序时刻。
   * @param stepMs - 周期步长。
   * @returns 缺口；空数组表示这段是连续的。
   */
  async function gapsWithin(
    query: FeedQuery,
    from: number,
    to: number,
    times: readonly number[],
    stepMs: number,
  ): Promise<BarGap[]> {
    if (options.inner.calendar !== undefined) {
      try {
        const calendar = await options.inner.calendar(query.venue, query.ticker, {
          from,
          to,
          session: query.session ?? 'regular',
        });
        return calendarGaps({ from, to }, calendar.windows, times, stepMs);
      } catch {
        // 日历失败只是一次降级，不影响「按时间轴找洞」这条兜底。
      }
    }
    return barGaps({ from, to }, times, stepMs);
  }

  return {
    /*
     * 单飞账本必须原样转出去：Router 的 `singleFlight` 计数与「同一窗口只打一次」
     * 都建立在「所有读路径共用内层那一本账」上。在共享层再包一份就等于没去重。
     */
    fly<T>(key: string, work: () => Promise<T>): Flight<T> {
      const fly = options.inner.fly;
      return fly === undefined ? { promise: work(), joined: false } : fly(key, work);
    },
    flightStats() {
      return options.inner.flightStats?.() ?? { inflight: 0, joined: 0, completed: 0 };
    },

    async bars(query) {
      const at = now();
      const tfMs = timeframeMs(query.timeframe);
      const window = windowOf(query);

      const venue = venueOf(query.venue);
      const reader = options.lake?.();
      const source = lakeSourceOf(venue, query, reader);
      const key = source?.key;
      const aggregate = source?.aggregate;
      /*
       * 湖里只存常规时段的 bar（采集驱动按交易日写），拿它回答 extended 会少掉
       * 盘前/盘后。所以非 regular 的读整条跳过湖：不读盘、不写回、也不 touch。
       *
       * 另一条跳过条件来自湖自己的声明：图表的 history 能力可以比湖宽（腾讯能读
       * 1m，但湖只归档 1d）。这种周期不该白读一次湖，更不该被「读即订阅」排进
       * 注定 blocked 的回填队列。
       */
      const useLake = query.online !== true
        && (query.session ?? 'regular') === 'regular'
        && (key === undefined || reader?.supportsSeries?.(key) !== false);

      /**
       * 读本地这一段。
       *
       * 聚合周期（周/月）从日线序列读整窗再聚合：`last` 是按请求周期算的，对日线
       * 会少读一个数量级，不能直接传给湖。
       */
      const readLake = reader === undefined || key === undefined
        ? undefined
        : async (from: number, to: number): Promise<FeedBar[]> => {
          const raw = await reader.readSeries(key, {
            from: from as EpochMs,
            to: to as EpochMs,
            ...(aggregate === undefined ? { last: window.limit } : {}),
          });
          const bars = raw.map(toFeedBar);
          return aggregate === undefined
            ? bars
            : selectAggregatedWindow(aggregateBars(bars, aggregate), aggregate, from, to, window.limit);
        };

      /*
       * **先画后补**的第一帧：盘上有几根就回几根，不补洞、不碰上游。
       *
       * 它故意**不进内存窗口缓存**（也不读）：这份可能带洞，缓存它会让随后那次
       * 修正请求命中同一条无效快照。盘上没有可用数据时落下去走普通读。
       */
      if (query.partial === true) {
        const lakeTo = Math.min(window.to, at);
        if (readLake !== undefined && useLake && lakeTo > window.from) {
          try {
            const bars = await readLake(window.from, lakeTo);
            if (bars.length > 0) {
              count('lake');
              return {
                bars,
                asOf: bars[bars.length - 1]!.time,
                sources: { lake: bars.length, cache: 0, upstream: 0 },
              };
            }
          } catch (error) {
            if (error instanceof Error && error.name === 'LakeRangeError') throw error;
            warn(`[dsh-invest] 读行情湖失败(先画后补),这一帧留空:${error instanceof Error ? error.message : String(error)}`);
          }
        }
        /*
         * 盘上没有可用数据:明确回空，**不要**落到下面的上游读。先画后补的意义
         * 是「不花额外流量」；这里若回源，没有湖的部署会为每一张图多打一次上游。
         */
        return { bars: [], asOf: at, sources: { lake: 0, cache: 0, upstream: 0 } };
      }

      const cached = windows.get(window.key);
      const reuseMs = query.online === true ? Math.min(ttlMs, ONLINE_TTL_MS) : Math.max(ttlMs, query.ttlMs ?? 0);
      if (cached !== undefined && at - cached.at < reuseMs) {
        // 命中即刷新 LRU 位置：热窗口不该比一次性的冷窗口先被淘汰。
        remember(windows, window.key, cached, maxWindows);
        count('memory');
        return {
          bars: [...cached.bars],
          asOf: cached.asOf,
          // `stale` 跟着窗口保存，命中时原样返回（不是每次重新猜）。
          ...(cached.stale === true ? { stale: true as const } : {}),
          sources: { lake: 0, cache: cached.bars.length, upstream: 0 },
        };
      }
      const liveBar = options.live?.()?.last({
        root,
        venue: query.venue,
        ticker: query.ticker,
        timeframe: query.timeframe,
        // 时段不传时 registry 按 regular 查：extended 读会拿到常规时段的 bar。
        ...(query.session === undefined ? {} : { session: query.session }),
      });
      const liveFresh = liveBar !== undefined && at - liveBar.bar.time < 3 * tfMs;

      /*
       * 「只取最后一根」的读(轮询回退、自选报价、盯盘喂价)直接用推送里的那一根:
       * 它比一次 REST 新,而且不花流量。
       *
       * 线上读**不**走这条:推送那一根本身可能是由湖/落盘缓存拼出来的(轮询源
       * 的 read 不走 `online`)。paper 的成交价必须能追溯到交易所,所以它宁可
       * 打一次上游。
       */
      if (query.online !== true && liveFresh && window.limit <= LIVE_TAIL_MAX_LIMIT) {
        count('live');
        const bars = [liveBar.bar];
        remember(windows, window.key, { bars, asOf: at, at }, maxWindows);
        // 推送里的那一根属于热层：它省掉了一次 REST。
        return { bars, asOf: at, sources: { lake: 0, cache: bars.length, upstream: 0 } };
      }

      /*
       * 整段已收盘的窗口优先读湖:湖里那份是共享的,读它既不花流量也不占并发。
       * (`to` 必须严格早于「现在这一根的结束」,否则最后那根可能还在形成。)
       */
      const lakeTo = Math.min(window.to, at);
      if (readLake !== undefined && useLake && lakeTo > window.from) {
        try {
          const bars = await readLake(window.from, lakeTo);
          /*
           * **湖就是默认的缓存**:盘上连续到窗口末端时,一根上游都不用打。
           *
           * 两条不能踩的线:
           *  1. **不能假设盘上那段是连续的**:湖会漏掉停摆期的 bar,缺口可能落在
           *     中间。只按首尾两根判断「缺头/缺尾」会把中间整段当成已有数据
           *     (2026-11-23 的日线图:11-06..11-20 空了 15 天,图上没有任何标记)。
           *  2. **头/中间的空洞不能逐段补**:交易所一页只回 `maxLimit` 根,而湖里
           *     的洞可能有几十个;逐段补等于把一次读放大成几十条串行请求(实测
           *     30 秒以上)。只有**尾巴**(形成中的那一根)值得单独补 —— 它在窗口
           *     最右边,补回来就是紧邻的一页。盘上不连续时整窗回源一次,窗口已经
           *     夹到一个上游页大小(见 `windowOf`)。
           */
          /*
           * 盘上那段的最后一根**在窗口之前**时不要拿它当「只缺尾巴」:补取的起点
           * 会落在窗口之外,而交易所一次只回 `maxLimit` 根、从 startTime **正序**
           * 回,于是补回来的仍是窗口之前的旧 bar,却被当成这次窗口的答案。
           * 这种情况直接当作盘上没有数据,按窗口走上游。
           */
          if (bars.length > 0 && bars[bars.length - 1]!.time + tfMs > window.from) {
            const cached = bars;
            const times = cached.map((bar) => bar.time);
            const have = new Set(times);
            /*
             * 聚合读的窗口是按请求周期反推的（320 根月线 = 26 年），湖的覆盖
             * 通常短得多；第一根聚合 bar 的起点还可能早于窗口（周桶从周一起）。
             * 起点从第一根算起：那段「洞」是湖的覆盖起点，不是中间漏了一段。
             * 拿窗口起点判「不连续」会永远回源，本地历史一根都用不上。
             */
            const gapFrom = aggregate === undefined ? window.from : times[0]!;
            const gaps = await gapsWithin(query, gapFrom, lakeTo, times, tfMs);
            /*
             * `gapsWithin` 的容差是 1.5 根:恰好只缺**一根**时它按「边界抖动」放过。
             * 但最后那一根是**形成中**的 K 线,不是抖动:湖只存收盘 bar,所以每次
             * 实时读都恰好缺它。少了这一根,图上最新价要等整根收盘才动一下。
             */
            const lastCached = times[times.length - 1]!;
            if (!liveFresh && lastCached + tfMs < lakeTo && !gaps.some((gap) => gap.to >= lastCached + tfMs)) {
              gaps.push({ from: lastCached, to: lakeTo });
            }
            // 缺口全部落在窗口末端 = 只差形成中的那一根 / 最后一段,可以单独补。
            if (gaps.every((gap) => gap.to >= lakeTo)) {
              const fetched: FeedBar[] = [];
              /*
               * 补取的来源要原样继承内层的归属:补到的那几根可能命中内层的
               * 内存/落盘缓存,一律记成 upstream 会虚增上游流量。
               */
              let fetchedSources: FeedSources = { lake: 0, cache: 0, upstream: 0 };
              /** 补取失败：盘上那份仍然是可用的，但必须标成旧数据。 */
              let backfillFailed = false;
              for (const gap of gaps) {
                const from = have.has(gap.from) ? gap.from + tfMs : gap.from;
                const to = have.has(gap.to) ? gap.to - tfMs : gap.to;
                if (to < from) continue;
                try {
                  const page = await options.inner.bars({
                    ...query,
                    from,
                    to,
                    limit: Math.max(1, Math.min(MAX_LIMIT, Math.ceil((to - from + 1) / tfMs))),
                  });
                  fetched.push(...page.bars);
                  fetchedSources = addSources(fetchedSources, sourcesOf(page));
                } catch (error) {
                  // 补不到就用盘上那份:盘上的数据是「旧」,不是「错」。
                  backfillFailed = true;
                  warn(`[dsh-invest] 行情湖缺口补取失败,先用盘上那份:${error instanceof Error ? error.message : String(error)}`);
                }
              }
              const merged = mergeBars([...cached, ...fetched], liveFresh ? [liveBar.bar] : [], window.limit);
              const asOf = merged[merged.length - 1]!.time;
              /*
               * 补到的那一段就是这次窗口要的答案,所以不因为「尾巴是补来的」标 stale。
               * 但补完末端那根**仍然没有**（上游还没产出 / 窗口进了未来）时,盘上那份
               * 就是旧数据:不标的话,执行会话的喂价会把几天前的 bar 当成今天的。
               */
              const tailMissing = asOf + tfMs < lakeTo;
              const sources = addSources({ lake: cached.length, cache: 0, upstream: 0 }, fetchedSources);
              const stale = backfillFailed || tailMissing;
              count('lake');
              if (fetched.length > 0) countGap(fetched.length);
              remember(windows, window.key, {
                bars: merged,
                asOf,
                at,
                ...(stale ? { stale: true as const } : {}),
              }, maxWindows);
              return {
                bars: merged,
                asOf,
                ...(stale ? { stale: true as const } : {}),
                sources,
              };
            }
            /*
             * 盘上不连续:不用这份。落到下面的整窗上游读（单飞 + 负缓存都在那儿），
             * 一次请求拿回连续的整页。
             */
          }
        } catch (error) {
          /*
           * 湖的范围错误是**调用方参数**的问题，不是「湖坏了」：回退上游会把一次
           * 400 变成一次成功/502，Router 的 bad-args 分支永远到不了。原样抛出去，
           * 由 Router 折成 400。
           *
           * 聚合读的范围是**我们自己造的**（周/月图去读整段日线），不是调用方给
           * 的：它超限只该退回上游，不该把一张周/月图判成参数错误。
           */
          if (aggregate === undefined && error instanceof Error && error.name === 'LakeRangeError') throw error;
          warn(`[dsh-invest] 读行情湖失败,回退上游:${error instanceof Error ? error.message : String(error)}`);
        }
      }

      const failed = failures.get(window.key);
      if (failed !== undefined && at - failed.at < negativeTtlMs) {
        // 重抛**原来那条** FeedError:错误码(not-covered / rate-limited …)是路由
        // 决定 404 / 429 / 502 的依据,换成一句新话就把语义丢了。
        throw failed.error;
      }

      /*
       * 单飞不再在共享层维护第四份 Map：`HostFeed` 的账本是所有读路径的公共
       * 底座，键带 `window:` 命名空间。这样「同一窗口并发只打一次」在内层与
       * 共享层是同一架飞机，`/health` 也能报出唯一的在飞数。
       */
      const flight = options.inner.fly?.(`window\u0000${window.key}`, () => options.inner.bars(query))
        ?? { promise: options.inner.bars(query), joined: false };
      const promise = flight.promise.then(async (result) => {
        count('upstream');
        failures.delete(window.key);
        /*
         * 读路径**只读不写**冷段：什么时候能写湖是采集驱动的事（它知道
         * 「已收盘」与批次边界）。在这里补写会让一次普通查询顺手改盘，也会把
         * 失败恢复的语义和存储的语义搅在一起。
         */
        remember(windows, window.key, {
          bars: [...result.bars],
          asOf: result.asOf,
          at,
          // 内层的落盘回退也会带 stale；缓存命中时必须原样还回去。
          ...(result.stale === true ? { stale: true as const } : {}),
        }, maxWindows);
        /*
         * 这条序列被读过 → 让湖把它订阅上(读即订阅)。传的是本次窗口的**绝对起点**
         * （`touch` 的第二参是时间戳，不是「多久以前」）。串行 await 会拖慢这次读,
         * 失败也只是少一条自动订阅,所以 fire-and-forget。
         */
        if (useLake && reader !== undefined && key !== undefined) {
          void reader.touch?.(key, window.from).catch(() => undefined);
        }
        // 推送比这次 REST 更新时,把那一根并进来(否则图表最后一根会落后一拍)。
        // 归属沿用内层结果:那一根来自活层,不属于 cold/hot/upstream 任何一档。
        // 线上读不并:它只认这次上游返回的那几根。
        if (liveFresh && query.online !== true) {
          return {
            ...result,
            bars: mergeBars(result.bars, [liveBar.bar], window.limit),
            sources: sourcesOf(result),
          };
        }
        return { ...result, sources: sourcesOf(result) };
      }, (error: unknown) => {
        /*
         * 只缓存**暂时性**失败。参数/标的不对是永久的,缓存它只会把一个立刻可诊断
         * 的错藏成「稍后重试」(与 `guard.ts` 的 4xx 决定同一条理由)。
         */
        if (error instanceof FeedError && (error.code === 'upstream-error' || error.code === 'rate-limited')) {
          remember(failures, window.key, { at: now(), error }, maxFailures);
        }
        throw error;
      });
      return promise;
    },

    symbols(venueId) {
      return options.inner.symbols(venueId);
    },

    /*
     * 冷段覆盖：只读湖，不补缺口、不写盘。没有湖/没有映射时「冷段覆盖为零」是
     * 事实而不是错误 —— 调用方据此知道这段必须回源，Router 不该把一次覆盖查询
     * 变成一次上游读。
     */
    async coverage(query) {
      const full = { from: query.from, to: query.to };
      const key = lakeKeyOf(venueOf(query.venue), query);
      const reader = options.lake?.();
      // 湖不支持的周期永远没有冷段；直接回答「全缺」，不去读一个注定为空的目录。
      if (reader === undefined || key === undefined || reader.supportsSeries?.(key) === false) {
        return { complete: false, bars: 0, gaps: [full] };
      }
      try {
        const bars = await reader.readSeries(key, {
          from: query.from as EpochMs,
          to: query.to as EpochMs,
        });
        const step = timeframeMs(query.timeframe);
        const times = bars.map((bar) => bar.eventTime);
        /*
         * 有交易所时钟时按开市窗口算缺口：周末/休市不是「冷段没覆盖到」。拿不到
         * 日历时退回纯时间轴口径（旧行为），宁可多报也不静默少报。
         */
        let gaps = barGaps(full, times, step);
        if (options.inner.calendar !== undefined) {
          try {
            const calendar = await options.inner.calendar(query.venue, query.ticker, {
              from: query.from,
              to: query.to,
              session: 'regular',
            });
            gaps = calendarGaps(full, calendar.windows, times, step);
          } catch {
            // 日历失败只是一次降级，不影响已读到的覆盖事实。
          }
        }
        return { complete: gaps.length === 0, bars: bars.length, gaps };
      } catch (error) {
        // 范围超限与「湖坏了」不同：它是参数错误，必须让调用方看见（Router 折 400），
        // 而不是回一份「覆盖为零」。
        if (error instanceof Error && error.name === 'LakeRangeError') throw error;
        // 读不动湖时如实说「冷段没有可用覆盖」，而不是回一份看起来完整的区间。
        warn(`[dsh-invest] 读行情湖覆盖失败:${error instanceof Error ? error.message : String(error)}`);
        return { complete: false, bars: 0, gaps: [full] };
      }
    },

    ...(options.inner.symbolInfo === undefined ? {} : {
      symbolInfo(venueId: string, ticker: string): Promise<VenueSymbol> {
        return options.inner.symbolInfo!(venueId, ticker);
      },
    }),
    ...(options.inner.calendar === undefined ? {} : {
      calendar(
        venueId: string,
        ticker: string,
        range: { readonly from: number; readonly to: number; readonly session: 'regular' | 'extended' },
      ): Promise<{ readonly windows: ReadonlyArray<readonly [number, number]> }> {
        return options.inner.calendar!(venueId, ticker, range);
      },
    }),
    ...(options.inner.venues === undefined ? {} : { venues: options.inner.venues }),
  };
}
