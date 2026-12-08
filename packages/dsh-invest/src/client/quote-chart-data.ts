/**
 * hover K 线的取数与短缓存。
 *
 * 预取与卡片打开走同一条请求：鼠标在行上停一下就开始读，等 hover 卡真正挂载时
 * 直接复用这条 in-flight/刚完成的 promise，不重复打宿主。窗口结束后由卡片自己
 * 订阅实时 bar；这里只负责历史与一次性预取。
 *
 * @module dsh-invest/client/quote-chart-data
 */

import type { BarRange, OHLCV } from '@luxalgo/vela';
import type { ContractSpec, MarketFamily } from '../shared/invest/identity.ts';
import { timeframeMsOf } from '../shared/timeframe.ts';
import type { WatchlistChartTarget } from '../shared/watchlist.ts';
import { marketIdentityIn, venueMarketOf } from './chart/venue-market.ts';
import { venueInfoOf } from './chart/venue-timeframes.ts';
import { loadDetailBars } from './detail-bars.ts';
import { quoteChartPlanOf, type QuoteChartPlan } from './quote-chart-plan.ts';

/** 自选行交给 hover 图的结构化标的；family 给实时订阅兜底。 */
export interface QuoteChartTarget extends WatchlistChartTarget {
  readonly family?: MarketFamily;
}

/** 实时订阅用的市场身份，由 venue 的市场声明补出来。 */
export interface QuoteChartIdentity {
  readonly family: MarketFamily;
  readonly contract?: ContractSpec;
}

/** 一次 hover 需要的全部数据。 */
export interface QuoteChartData {
  readonly plan: QuoteChartPlan;
  readonly bars: readonly OHLCV[];
  readonly identity?: QuoteChartIdentity;
}

/** 只取计划与时区，不拉历史;给直接复用行情 spark 的分时用。 */
export interface QuoteChartContext {
  readonly plan: QuoteChartPlan;
  readonly identity?: QuoteChartIdentity;
}

/** 预取结果的短暂保留：跨过 hover 的悬停延迟，不成为永久数据缓存。 */
const CACHE_MS = 15_000;
const CACHE_MAX = 12;
const CACHE = new Map<string, { readonly at: number; readonly promise: Promise<QuoteChartData> }>();

function cacheKeyOf(target: QuoteChartTarget, locale: 'zh' | 'en', timeframeMs?: number): string {
  return [
    locale,
    target.venue,
    target.market ?? '',
    target.ticker,
    target.family ?? '',
    timeframeMs ?? '',
  ].join('\u0000');
}

function evictExpired(now: number): void {
  for (const [key, entry] of CACHE) {
    if (now - entry.at >= CACHE_MS) CACHE.delete(key);
  }
  while (CACHE.size > CACHE_MAX) {
    const oldest = CACHE.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    CACHE.delete(oldest);
  }
}

function withinPlan(bars: readonly OHLCV[], plan: QuoteChartPlan): OHLCV[] {
  const from = plan.from;
  const to = plan.to;
  const filtered = bars
    .filter((bar) => Number.isFinite(bar.time)
      && (from === undefined || bar.time >= from)
      && (to === undefined || bar.time <= to))
    .sort((left, right) => left.time - right.time);
  return filtered.length > plan.limit ? filtered.slice(-plan.limit) : filtered;
}

function mergeBars(first: readonly OHLCV[], second: readonly OHLCV[]): OHLCV[] {
  const byTime = new Map<number, OHLCV>();
  for (const bar of first) byTime.set(bar.time, bar);
  for (const bar of second) byTime.set(bar.time, bar);
  return [...byTime.values()].sort((left, right) => left.time - right.time);
}

function pageRange(plan: QuoteChartPlan, limit: number, to: number): BarRange {
  return {
    limit,
    to,
    ...(plan.mode === 'intraday' ? { session: 'regular' } : {}),
  };
}

/**
 * 只取 hover 图的计划/时区/订阅身份，不读历史。
 *
 * 分时图要走自选走势列的 `spark`，不再另起一条 `/router/history`;但画时间轴和
 * 订阅身份仍需要 venue 的时钟与市场声明，所以单独把这段读出来。
 * @param target - 结构化标的。
 * @param locale - 界面语言。
 * @param now - 当前时刻。
 * @returns 计划与订阅身份。
 */
export async function loadQuoteChartContext(
  target: QuoteChartTarget,
  locale: 'zh' | 'en',
  now = Date.now(),
  timeframeMs?: number,
): Promise<QuoteChartContext> {
  const info = await venueInfoOf(target.venue, locale);
  const basePlan = quoteChartPlanOf({
    ...(info?.timeframes === undefined ? {} : { timeframes: info.timeframes }),
    ...(info?.clock === undefined ? {} : { clock: info.clock }),
    now,
  });
  const timeframe = timeframeMs === undefined
    ? undefined
    : info?.timeframes?.find((one) => timeframeMsOf(one) === timeframeMs);
  const plan = timeframe === undefined || timeframeMs === undefined
    ? basePlan
    : {
      ...basePlan,
      timeframe,
      limit: Math.max(2, Math.ceil(((basePlan.to ?? now) - (basePlan.from ?? now)) / timeframeMs) + 2),
    };
  const declared = target.market === undefined
    ? (info === undefined ? undefined : venueMarketOf(info, target.market))
    : marketIdentityIn(info, target.market)
      ?? (info === undefined ? undefined : venueMarketOf(info, target.market));
  const identity: QuoteChartIdentity | undefined = declared !== undefined
    ? {
      family: declared.family,
      ...(declared.contract === undefined ? {} : { contract: declared.contract }),
    }
    : target.family === undefined ? undefined : { family: target.family };
  return {
    plan,
    ...(identity === undefined ? {} : { identity }),
  };
}

/**
 * 读一次 hover 图的数据。相同标的在短缓存窗口内复用同一条 promise。
 * @param target - 结构化标的。
 * @param locale - 界面语言（venue 投影按它登记展示名）。
 * @param now - 当前时刻；单测可注入。
 * @returns 计划、历史 bar 与实时订阅身份。
 */
export function loadQuoteChartData(
  target: QuoteChartTarget,
  locale: 'zh' | 'en',
  now = Date.now(),
  options: { readonly timeframeMs?: number } = {},
): Promise<QuoteChartData> {
  const key = cacheKeyOf(target, locale, options.timeframeMs);
  const cached = CACHE.get(key);
  if (cached !== undefined && now - cached.at < CACHE_MS) return cached.promise;
  const promise = (async (): Promise<QuoteChartData> => {
    const { plan, identity } = await loadQuoteChartContext(target, locale, now, options.timeframeMs);
    const query = {
      venue: target.venue,
      ticker: target.ticker,
      ...(target.market === undefined ? {} : { market: target.market }),
    };
    const barMs = timeframeMsOf(plan.timeframe) ?? 60_000;
    let fetched: OHLCV[] = [];
    let cursor = plan.to ?? now;
    /*
     * 从最新一页向更早翻。HostFeed 带 from 的一页按「窗口最早」返回，单次只回
     * venue.maxLimit 根；直接要 24h / 1m 的 1440 根会被截成最早的一页，图上的
     * 时间和报价的高低价就对不上。不带 from、只带 to 的窗口才是最近一页。
     */
    for (let page = 0; page < 32; page += 1) {
      const earliest = fetched[0]?.time;
      const remaining = earliest === undefined || plan.from === undefined
        ? plan.limit
        : Math.max(2, Math.min(plan.limit, Math.ceil((earliest - plan.from) / barMs) + 1));
      const pageBars = await loadDetailBars(query, plan.timeframe, pageRange(plan, remaining, cursor), { fresh: true });
      if (pageBars.length === 0) break;
      const merged = mergeBars(fetched, pageBars);
      if (merged.length === fetched.length) break;
      fetched = merged;
      if (plan.from === undefined) break;
      const first = fetched[0];
      if (first === undefined || first.time - plan.from <= barMs) break;
      cursor = first.time - 1;
    }
    const bars = withinPlan(fetched, plan);
    return {
      plan,
      bars,
      ...(identity === undefined ? {} : { identity }),
    };
  })();
  CACHE.set(key, { at: now, promise });
  void promise.catch(() => {
    if (CACHE.get(key)?.promise === promise) CACHE.delete(key);
  });
  evictExpired(now);
  return promise;
}

/**
 * hover 前的预取：先把这段历史拉到本地。
 *
 * 失败不外抛：卡片打开时会按正常错误态再读一次，预取不该制造未处理的拒绝。
 * @param target - 结构化标的。
 * @param locale - 界面语言。
 */
export async function preloadQuoteHoverChart(
  target: QuoteChartTarget,
  locale: 'zh' | 'en',
): Promise<void> {
  try {
    await loadQuoteChartData(target, locale);
  } catch {
    // 打开卡片时重新请求并显示错误态。
  }
}
