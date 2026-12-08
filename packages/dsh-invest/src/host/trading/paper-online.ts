// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * paper 撮合的**线上**行情面。
 *
 * paper 的成交价必须是交易所此刻的价格。湖里那份是下载好的历史：它的最后一根
 * 可能停在下单前的几分钟甚至几天，拿它撮合会把成交价算成历史价（旧实现正是
 * 这么做的）。这里只给 `HostFeed` 一个 `online: true` 的查询，明确跳过冷段与
 * 落盘回退；拿不到新鲜 bar 就返回 undefined，由执行器回落委托参考价。
 *
 * 本地价格只属于 replay（冻结窗口的回放）；两者的边界由这一层表达，不靠调用方
 * 自觉。
 *
 * @module dsh-invest/host/trading/paper-online
 */

import type { FeedBar, FeedQuery, FeedResult, HostFeed, Venue, VenueSymbol } from '../feed/index.ts';
import { velaTimeframe, velaTimeframeMs } from '../../shared/invest/timeframe.ts';
import { normalizeVenueClock, type VenueClock } from '../../shared/venue-clock.ts';
import { auctionAt, nextOpenAt, openWindows, sessionAt } from '../../shared/venue-session.ts';
import type { PaperBar, PaperBarQuery, PaperInstrument, PaperInstrumentQuery, PaperMarketRef, PaperMarketSession } from './executors.ts';

/** 实时报价；paper 的 bar 数据面拿不到时用它合成一根只含现价的 bar。 */
export interface PaperQuote {
  readonly price: number;
  readonly at: number;
  readonly prevClose?: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
}

/**
 * 用实时报价补 paper bar：保留已有 bar 的 OHLC（日线的高低仍可用于限价穿越），
 * 收盘价与时刻换成报价。报价比 bar 新不足一分钟时保留 bar，避免 1m 撮合被
 * quote 的轮询延迟搅乱。
 */
export function paperBarFromQuote(bar: PaperBar | undefined, quote: PaperQuote): PaperBar {
  if (bar !== undefined && bar.at >= quote.at - 60_000) {
    return {
      ...bar,
      ...(bar.prevClose === undefined && quote.prevClose !== undefined ? { prevClose: quote.prevClose } : {}),
    };
  }
  const prevClose = quote.prevClose ?? bar?.prevClose;
  return {
    at: quote.at,
    open: bar?.open ?? quote.open ?? quote.price,
    high: bar?.high ?? quote.high ?? quote.price,
    low: bar?.low ?? quote.low ?? quote.price,
    close: quote.price,
    ...(prevClose === undefined ? {} : { prevClose }),
  };
}

/** 上一交易日收盘价缓存；同一交易日内不重复读日线。按 feed 实例隔离，换设置就重算。 */
const PREV_CLOSE_CACHE = new WeakMap<PaperOnlineFeed, Map<string, number>>();
const PREV_CLOSE_CACHE_LIMIT = 512;

/** 本地日期键（`YYYY-MM-DD`）；不依赖宿主进程时区。 */
function localDayKey(time: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(time));
  const value = (type: 'year' | 'month' | 'day'): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

/** 这里真正用到的宿主行情面；测试替身只需要这三个成员。 */
export type PaperOnlineFeed = Pick<HostFeed, 'bars'> & {
  readonly venues?: readonly Venue[];
  readonly symbolInfo?: (venue: string, ticker: string, market?: string) => Promise<VenueSymbol>;
};

/**
 * 线上 ticker。
 *
 * 交易面交给 `PaperMarketRef` 的 ticker 已经是源侧写法；只有 ccxt 这类把
 * `BTC/USDT` 编成路径段的源会带 `%2F`（湖的 symbol 约束）。线上读用统一写法，
 * 所以这里解一次编码。解不开的串（真的含 `%`）原样交给上游，不猜。
 * @param raw - 结构化的交易面 ticker。
 * @returns 线上行情面认的 ticker。
 */
export function onlinePaperTickerOf(raw: string): string {
  const ticker = raw.trim();
  if (!ticker.includes('%')) return ticker;
  try {
    return decodeURIComponent(ticker);
  } catch {
    return ticker;
  }
}

/**
 * 这次 paper 读用哪个周期。
 *
 * 执行器钉了周期（日线变体是 `1d`）就用它；否则取 venue 声明里**最细**的那一档。
 * 旧实现取湖里「最新的一条序列」，而湖装了什么周期取决于下载过什么——同一台
 * 机器上有没有下载任务会改变撮合粒度。线上读按数据源自己的周期表选，不再受
 * 本地文件影响。
 * @param feed - 宿主行情面（拿 venue 的周期表）。
 * @param query - paper 的读查询。
 * @returns Vela 周期写法；venue 不认识或没有周期时 undefined。
 */
export function paperOnlineTimeframeOf(
  feed: Pick<PaperOnlineFeed, 'venues'>,
  query: Pick<PaperBarQuery, 'venue' | 'timeframe'>,
): string | undefined {
  if (query.timeframe !== undefined) return velaTimeframe(query.timeframe) ?? query.timeframe;
  const venue = feed.venues?.find((entry) => entry.id === query.venue);
  if (venue === undefined) return undefined;
  const known = venue.timeframes.filter((timeframe) => velaTimeframeMs(timeframe) !== undefined);
  known.sort((left, right) => (velaTimeframeMs(left) ?? 0) - (velaTimeframeMs(right) ?? 0));
  return known[0];
}

/** 线上给的一根 bar → paper 的形状；坏价当没有数据。 */
function toPaperBar(bars: readonly FeedBar[]): PaperBar | undefined {
  const bar = bars.at(-1);
  if (bar === undefined) return undefined;
  if (!Number.isFinite(bar.close) || bar.close <= 0) return undefined;
  const previous = bars.at(-2);
  return {
    at: bar.time,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(previous === undefined || !Number.isFinite(previous.close) || previous.close <= 0
      ? {}
      : { prevClose: previous.close }),
  };
}

/**
 * 合并两个来源的标的规格。
 *
 * 线上 `symbolInfo` 只给得出 `tickSize` / `name`；湖的 `instrument.json` 还能给
 * `stepSize` / `minQty` / `minNotional` / `contractSize`。两边都保留、线上覆盖
 * 同名静态字段：能线上拿到的就以线上为准，拿不到的仍用湖，不因为一个来源缺字段
 * 就整份丢掉。
 * @param local - 湖里的规格。
 * @param online - 线上目录能给的规格。
 * @returns 合并后的规格；两边都没有时 undefined。
 */
export function mergePaperInstrument(
  local: PaperInstrument | undefined,
  online: PaperInstrument | undefined,
): PaperInstrument | undefined {
  if (local === undefined) return online;
  if (online === undefined) return local;
  return {
    ...local,
    ...(online.tickSize === undefined ? {} : { tickSize: online.tickSize }),
    ...(online.name === undefined ? {} : { name: online.name }),
  };
}

/**
 * 读 paper 撮合要用的最后一根线上 bar。
 *
 * `limit: 2` 是为了拿到「昨收」；成交判定只需要最后一根。失败由调用方折成
 * 「没有行情」，这里不吞异常以外的恢复：`stale` 是**旧数据**，不是线上价，
 * 必须当没有。
 * @param feed - 宿主行情面。
 * @param query - paper 的结构化身份与可选周期。
 * @returns 最后一根 bar；读不到新鲜数据时 undefined。
 */
export async function onlinePaperBarOf(
  feed: PaperOnlineFeed,
  query: PaperBarQuery,
): Promise<PaperBar | undefined> {
  const timeframe = paperOnlineTimeframeOf(feed, query);
  if (timeframe === undefined) return undefined;
  const request: FeedQuery = {
    venue: query.venue,
    ticker: onlinePaperTickerOf(query.ticker),
    market: query.marketType,
    timeframe,
    limit: 2,
    online: true,
  };
  const result: FeedResult = await feed.bars(request);
  if (result.stale === true) return undefined;
  const bar = toPaperBar(result.bars);
  if (bar === undefined) return undefined;
  if (timeframe === 'D') return bar;
  /*
   * `toPaperBar` 的 `prevClose` 对分钟线来说是上一分钟收盘，不是交易所昨收。
   * 涨跌停、一字板和价格笼子都按昨收算，所以分钟撮合要另读一次日线。
   */
  const clock = onlinePaperClockOf(feed, query);
  // 连续市场没有昨收的概念，保留 toPaperBar 的分钟前值，也不多打一次日线。
  if (clock === undefined) return bar;
  const prevClose = await previousDailyCloseOf(feed, query, bar, clock);
  if (prevClose === undefined) {
    const { prevClose: _minuteClose, ...withoutPrevClose } = bar;
    return withoutPrevClose;
  }
  return { ...bar, prevClose };
}

/**
 * 上一交易日收盘价：取日线序列里严格早于当前 bar 所属交易日的最后一根。
 *
 * 日线序列可能已经包含今天的未完成 bar；按本地日期判断，避免把今天当昨收。
 * 读不到时返回 undefined，调用方会去掉错误的分钟级 `prevClose`，让涨跌停
 * 退回参考价/开盘价，不用一个错的昨收。
 */
async function previousDailyCloseOf(
  feed: PaperOnlineFeed,
  query: PaperBarQuery,
  bar: PaperBar,
  clock: VenueClock,
): Promise<number | undefined> {
  const venue = feed.venues?.find((entry) => entry.id === query.venue);
  if (venue === undefined || !venue.timeframes.includes('D')) return undefined;
  const timeZone = clock.timezone;
  const day = localDayKey(bar.at, timeZone);
  let cache = PREV_CLOSE_CACHE.get(feed);
  if (cache === undefined) {
    cache = new Map<string, number>();
    PREV_CLOSE_CACHE.set(feed, cache);
  }
  const cacheKey = `${query.venue}\u0000${query.marketType}\u0000${query.ticker}\u0000${day}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;
  const daily = await feed.bars({
    venue: query.venue,
    ticker: onlinePaperTickerOf(query.ticker),
    market: query.marketType,
    timeframe: 'D',
    limit: 2,
    online: true,
  }).catch(() => undefined);
  if (daily === undefined || daily.stale === true) return undefined;
  const last = daily.bars.at(-1);
  if (last === undefined) return undefined;
  const sameDay = localDayKey(last.time, timeZone) === day;
  const previous = sameDay ? daily.bars.at(-2) : last;
  const close = previous?.close;
  if (close === undefined || !Number.isFinite(close) || close <= 0) return undefined;
  if (cache.size >= PREV_CLOSE_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(cacheKey, close);
  return close;
}

/**
 * 线上能拿到的标的静态规格。
 *
 * 只有 `mintick`（最小价格变动）与展示名；`stepSize` / `minNotional` /
 * `contractSize` 这些交易所过滤器字段不在行情面里，仍由湖的 `instrument.json`
 * 提供。所以它只是**湖没有时的补位**，不是完整替代。
 * @param feed - 宿主行情面。
 * @param query - 结构化身份。
 * @returns 能补的字段；行情面答不了时 undefined。
 */
export async function onlinePaperInstrumentOf(
  feed: Pick<PaperOnlineFeed, 'symbolInfo'>,
  query: PaperInstrumentQuery,
): Promise<PaperInstrument | undefined> {
  if (feed.symbolInfo === undefined) return undefined;
  const info = await feed.symbolInfo(query.venue, onlinePaperTickerOf(query.ticker), query.marketType);
  const tickSize = info.mintick;
  return {
    ...(tickSize !== undefined && Number.isFinite(tickSize) && tickSize > 0 ? { tickSize } : {}),
    ...(info.description === undefined || info.description === '' ? {} : { name: info.description }),
  };
}

/**
 * 这个标的所在市场当前的交易时段。
 *
 * 只读 venue 声明里的时钟（时区、时段、节假日），不打上游。闭市时 paper 引擎
 * 不能用最后一根旧 bar 撮合；市价单要拒绝，限价单要挂到下一交易时段。
 * @param feed - 宿主行情面（拿 venue 时钟）。
 * @param query - 结构化身份。
 * @param at - 当前时刻（epoch 毫秒）。
 * @returns 开/闭市与下一次开盘；连续市场返回 undefined。
 */
export function onlinePaperSessionOf(
  feed: Pick<PaperOnlineFeed, 'venues'>,
  query: PaperMarketRef,
  at: number,
): PaperMarketSession | undefined {
  const clock: VenueClock | undefined = onlinePaperClockOf(feed, query);
  if (clock === undefined) return undefined;
  // 集合竞价只接限价单：按闭市处理，限价单挂着，市价单拒绝。
  if (auctionAt(clock, at)) {
    const next = nextOpenAt(clock, at);
    return { open: false, ...(next === undefined ? {} : { nextOpenAt: next }) };
  }
  if (openWindows(clock, { from: at, to: at + 1 }, 'regular').length > 0) {
    const session = sessionAt(clock, at);
    return { open: true, ...(session === undefined ? {} : { start: session.start }) };
  }
  const next = nextOpenAt(clock, at);
  return { open: false, ...(next === undefined ? {} : { nextOpenAt: next }) };
}

/**
 * 标的时钟：标的级 `clockOf` 优先，其次 venue 级。
 * @param feed - 宿主行情面。
 * @param query - 结构化身份。
 * @returns 规整后的时钟；没有/非法时 undefined（按连续市场处理）。
 */
function onlinePaperClockOf(
  feed: Pick<PaperOnlineFeed, 'venues'>,
  query: PaperMarketRef,
): VenueClock | undefined {
  const venue = feed.venues?.find((entry) => entry.id === query.venue);
  if (venue === undefined) return undefined;
  let resolved = venue.clock;
  if (venue.clockOf !== undefined) {
    try {
      resolved = venue.clockOf(onlinePaperTickerOf(query.ticker)) ?? resolved;
    } catch {
      // 外部 clockOf 抛错只让这个标的退回 venue 级时钟。
    }
  }
  return normalizeVenueClock(resolved);
}
