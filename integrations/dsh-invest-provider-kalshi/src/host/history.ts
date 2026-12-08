// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 概率 K 线：上游 60 分钟桶 → 契约周期的一页。
 *
 * 上游两条硬约束决定了这一层的形状：
 *
 *  1. `period_interval=1440` **恒回空数组**（2026-11-28 实测），`1` 与 `60` 可用。
 *     所以日线是**本地**由 1h 聚出来的：OHLC = 当天第一根的开盘 / 极值 / 最后一根
 *     的收盘，volume 求和，`eventTime` 是 UTC 的 00:00。
 *  2. 单次请求最多 5000 根（400 的正文写着 `max candlesticks: 5000`，5001 就回
 *     400）。所以窗口按 5000 根切段，从 `to` 往过去走 —— 图表的回溯分页需要的
 *     正是紧邻 `to` 的那一段。
 *
 * series ticker 从 market 详情的 `event_ticker` 推（前缀）。它在合约生命周期里
 * 不变，所以按 ticker 缓存；**bar 本身不缓存**（04-bars §9：内存 LRU、单飞、
 * 落盘回退与湖热读都在宿主）。
 *
 * @module dsh-invest-provider-kalshi/host/history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import {
  BASE,
  DAY_MS,
  HISTORY_MAX_SLICES,
  HISTORY_PAGE_SIZE,
  HISTORY_TIMEFRAMES,
  MARKET_KEY,
  SOURCE_PERIOD_SECONDS,
  UPSTREAM_MAX_CANDLES,
  USER_AGENT,
} from '../shared/descriptor.ts';
import { classifyKalshiError, errorOfResponse, KalshiError } from './errors.ts';
import { barOf, dailyOf, pageOfBars, parseCandlesticks, parseMarketDetail } from './parse.ts';
import { parseTicker, seriesOf } from './ticker.ts';
import { candlesticksUrl, marketUrl } from './urls.ts';

/** 一个上游请求窗口（秒，含端点）。 */
export interface Slice {
  readonly startSeconds: number;
  readonly endSeconds: number;
}

/** 历史切面的构造参数。 */
export interface HistoryOptions {
  /** 上游 origin（测试/镜像可换）。 */
  readonly base?: string;
  /** 时钟；测试注入固定值。 */
  readonly now?: () => number;
  /** 一次 fetch 最多切几段（缺省 {@link HISTORY_MAX_SLICES}）。 */
  readonly maxSlices?: number;
}

/** 每个周期的名义长度（回推窗口、判周期用）。 */
const BAR_MS: Readonly<Record<string, number>> = Object.freeze({
  '1h': SOURCE_PERIOD_SECONDS * 1000,
  '1d': DAY_MS,
});

/** 一段最多覆盖多少秒（5000 根 × 3600 秒）。 */
const MAX_SLICE_SECONDS = UPSTREAM_MAX_CANDLES * SOURCE_PERIOD_SECONDS;

/** 出站头（与目录同一个 UA）。 */
const HEADERS = { 'user-agent': USER_AGENT };

/**
 * 把窗口切成上游允许的段（每段 ≤5000 根 1h）。
 *
 * 从 `to` 往过去走：即使 `maxSlices` 截掉了更早的部分，拿到的也一定是紧邻 `to`
 * 的那一段（回溯分页的第一页）。`endSeconds` 向上取整，让覆盖 `to` 的那一刻所属
 * 的那根（`end_period_ts` 就是上限）也在窗口里。
 * @param from - 窗口起点（epoch ms）。
 * @param to - 窗口终点（epoch ms）。
 * @param maxSlices - 最多切几段。
 * @returns 从新到旧的段。
 */
export function planSlices(from: number, to: number, maxSlices = HISTORY_MAX_SLICES): Slice[] {
  const slices: Slice[] = [];
  let endSeconds = Math.ceil(to / 1000);
  const startLimit = Math.floor(from / 1000);
  const cap = Math.max(1, Math.floor(maxSlices));
  while (slices.length < cap && endSeconds > startLimit) {
    const startSeconds = Math.max(startLimit, endSeconds - MAX_SLICE_SECONDS);
    slices.push({ startSeconds, endSeconds });
    endSeconds = startSeconds;
  }
  return slices;
}

/** 一串 bar 按 `eventTime` 去重（后到的覆盖先到的）并升序。 */
function mergeBars(bars: readonly Bar[]): Bar[] {
  const byTime = new Map<number, Bar>();
  for (const bar of bars) byTime.set(bar.eventTime, bar);
  return [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime);
}

/**
 * 造历史切面。
 * @param options - origin、时钟与切片上限。
 * @returns `history` 切面。
 */
export function createKalshiHistory(options: HistoryOptions = {}): HistoryFacet {
  const base = options.base ?? BASE;
  const now = options.now ?? (() => Date.now());
  const maxSlices = options.maxSlices ?? HISTORY_MAX_SLICES;
  /** ticker → series。只缓存这条推导（不缓存 bar）。 */
  const seriesCache = new Map<string, string>();

  /**
   * 回查并缓存 series ticker。
   * @param ticker - 规范 ticker。
   * @param port - 宿主出站面。
   * @returns series ticker。
   */
  async function seriesFor(ticker: string, port: EgressPort): Promise<string> {
    const cached = seriesCache.get(ticker);
    if (cached !== undefined) return cached;
    const response = await port.fetchJson(marketUrl(ticker, base), { headers: HEADERS });
    if (response.status !== 200) {
      throw errorOfResponse(response.status, `kalshi /markets/${ticker}`, response.body);
    }
    const market = parseMarketDetail(response.body);
    if (market === undefined) {
      throw new KalshiError('upstream-error', `kalshi /markets/${ticker} 的形状不认识（缺 market 记录）`);
    }
    const series = seriesOf(market.eventTicker, ticker);
    if (series === undefined) {
      throw new KalshiError('not-covered', `kalshi 没有 ${ticker} 的 series（上游既无 event_ticker 也无法从 ticker 推）`);
    }
    // 上限只是防御：真实 ticker 数量远小于它，且每个 ticker 只写一次。
    if (seriesCache.size >= 512) seriesCache.clear();
    seriesCache.set(ticker, series);
    return series;
  }

  /**
   * 读一段 1h K 线。
   * @param ticker - 规范 ticker。
   * @param series - series ticker。
   * @param slice - 一段（秒）。
   * @param port - 宿主出站面。
   * @returns 1h bar。
   */
  async function readSlice(
    ticker: string,
    series: string,
    slice: Slice,
    port: EgressPort,
  ): Promise<Bar[]> {
    const response = await port.fetchJson(
      candlesticksUrl(series, ticker, slice.startSeconds, slice.endSeconds, base),
      { headers: HEADERS },
    );
    if (response.status !== 200) {
      throw errorOfResponse(response.status, `kalshi /series/${series}/…/candlesticks`, response.body);
    }
    let page;
    try {
      page = parseCandlesticks(response.body);
    } catch (error) {
      throw new KalshiError(
        'upstream-error',
        `kalshi candlesticks 解析失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (page === undefined) {
      throw new KalshiError('upstream-error', 'kalshi candlesticks 的形状不认识（缺 candlesticks 数组）');
    }
    return page.rows.map(barOf);
  }

  return {
    caps: {
      markets: [MARKET_KEY],
      timeframes: [...HISTORY_TIMEFRAMES],
      pageSize: HISTORY_PAGE_SIZE,
      // 预测市场没有复权：价格就是概率本身。
      adjust: ['none'],
      // 预测市场按资产族成组（和 spot 一样）：图表/自选的请求带 venue 前缀，
      // 只落到那一家；按交易所拆只会多出一个没有比较意义的场景。
      planes: { prediction: 'prediction' },
    },
    async fetch(q: HistoryQuery, port) {
      const ticker = parseTicker(q.series.symbol);
      if (ticker === undefined) {
        throw new KalshiError('not-covered', `${q.series.symbol} 不是 kalshi 标的（ticker 形如 KXBTCD-26NOV2817-T58999.99）`);
      }
      const timeframe = q.series.timeframe;
      const barMs = BAR_MS[timeframe];
      if (barMs === undefined) {
        throw new KalshiError('not-covered', `kalshi 不提供周期 ${String(timeframe)}`);
      }

      const limit = Math.max(1, Math.floor(q.limit ?? 300));
      const to = typeof q.to === 'number' && Number.isFinite(q.to) ? q.to : now();
      const from = typeof q.from === 'number' && Number.isFinite(q.from) ? q.from : to - limit * barMs;
      if (to < from) {
        throw new KalshiError('bad-args', `窗口起点晚于终点：${String(from)} > ${String(to)}`);
      }

      const series = await seriesFor(ticker, port);
      const slices = planSlices(from, to, maxSlices);

      const chunks: Bar[] = [];
      for (const slice of slices) {
        chunks.push(...await readSlice(ticker, series, slice, port));
      }
      const hourly = mergeBars(chunks);
      const bars = timeframe === '1d' ? dailyOf(hourly) : hourly;

      /*
       * 窗口里一根都没有是**合法的一页**（上市前 / 还没成交 / 翻到 series 起点之前）。
       * 返回空数组让客户端干净地停下；抛 not-covered 会让回溯分页误以为标的消失。
       */
      return { bars: pageOfBars(bars, from, to, limit) };
    },
    classifyError: classifyKalshiError,
  };
}
