/**
 * 价格 K 线：42 的 OHLC 端点 → 契约层的一页。
 *
 * 上游按**秒**计时，`limit` 上限 5000。`limit` 在窗口比它大时不是「截尾」而是
 * 抽稀（实测 41 根 / limit=3 返回首中尾三根）；所以每次请求的窗口必须不超过
 * `limit` 根，不能用「大窗口 + 小 limit」去拿尾部。
 *
 * @module dsh-invest-provider-fortytwo/host/history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import {
  BASE,
  HISTORY_MAX_POINTS,
  HISTORY_TIMEFRAMES,
  MARKET_KEY,
  USER_AGENT,
} from '../shared/descriptor.ts';
import { classifyFortytwoError, errorOfResponse, FortyTwoError } from './errors.ts';
import { parseOhlc } from './parse.ts';
import { parseTicker } from './ticker.ts';
import { ohlcUrl } from './urls.ts';

/** 每个周期的名义毫秒数。 */
const BAR_MS: Readonly<Record<string, number>> = Object.freeze({
  '1s': 1_000,
  '10s': 10_000,
  '1m': 60_000,
  '3m': 180_000,
  '30m': 1_800_000,
  '2h': 7_200_000,
  '6h': 21_600_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
});

const HEADERS = { 'user-agent': USER_AGENT };

/** 历史切面的可注入面。 */
export interface HistoryOptions {
  readonly base?: string;
  readonly now?: () => number;
}

/**
 * 把一页 OHLC 点变成 bar。
 * @param point - 上游点（时间为 Unix 秒）。
 * @param floor - 过滤下界（毫秒）。
 * @param ceiling - 过滤上界（毫秒）。
 * @returns bar 或 undefined（时间不在窗口内）。
 */
function barOf(point: { t: number; o: number; h: number; l: number; c: number; v?: number }, floor: number, ceiling: number): Bar | undefined {
  const time = point.t * 1_000;
  if (!Number.isFinite(time) || time < floor || time > ceiling) return undefined;
  return {
    eventTime: time as Bar['eventTime'],
    open: point.o,
    high: point.h,
    low: point.l,
    close: point.c,
    ...(point.v === undefined ? {} : { volume: point.v }),
  };
}

/**
 * 造历史切面。
 * @param options - origin 与时钟。
 * @returns `history` 切面。
 */
export function createFortytwoHistory(options: HistoryOptions = {}): HistoryFacet {
  const base = options.base ?? BASE;
  const now = options.now ?? (() => Date.now());

  return {
    caps: {
      markets: [MARKET_KEY],
      timeframes: [...HISTORY_TIMEFRAMES],
      pageSize: HISTORY_MAX_POINTS,
      adjust: ['none'],
      planes: { prediction: 'prediction' },
    },
    async fetch(q: HistoryQuery, port: EgressPort): Promise<{ bars: readonly Bar[] }> {
      const ticker = parseTicker(q.series.symbol);
      if (ticker === undefined) {
        throw new FortyTwoError('not-covered', `${q.series.symbol} 不是 42.space 标的（应为 <marketAddress>.<tokenId>）`);
      }
      const timeframe = q.series.timeframe;
      const barMs = BAR_MS[timeframe];
      if (barMs === undefined) {
        throw new FortyTwoError('not-covered', `42.space 不提供周期 ${String(timeframe)}`);
      }
      const limit = Math.max(1, Math.min(HISTORY_MAX_POINTS, Math.floor(q.limit ?? 300)));
      const to = typeof q.to === 'number' && Number.isFinite(q.to) ? q.to : now();
      const requestedFrom = typeof q.from === 'number' && Number.isFinite(q.from)
        ? q.from
        : to - limit * barMs;
      if (!Number.isFinite(to) || !Number.isFinite(requestedFrom) || requestedFrom > to) {
        throw new FortyTwoError('bad-args', `窗口不合法：${String(requestedFrom)} > ${String(to)}`);
      }
      // 只请求紧邻 to 的 limit 根；窗口再大时上游会抽稀，不能这样拿尾页。
      const windowStart = Math.max(requestedFrom, to - limit * barMs + 1);
      const startSeconds = Math.ceil(windowStart / 1_000);
      const endSeconds = Math.floor(to / 1_000);
      if (startSeconds > endSeconds) return { bars: [] };

      const response = await port.fetchJson(
        ohlcUrl({
          market: ticker.market,
          tokenId: ticker.tokenId,
          interval: timeframe,
          startSeconds,
          endSeconds,
          limit,
        }, base),
        { headers: HEADERS },
      );
      if (response.status !== 200) {
        throw errorOfResponse(response.status, '42 /api/v1/market-data/ohlc', response.body);
      }
      const points = parseOhlc(response.body);
      if (points === undefined) {
        throw new FortyTwoError('upstream-error', '42 OHLC 的形状不认识（缺 data 数组）');
      }
      const byTime = new Map<number, Bar>();
      for (const point of points) {
        const bar = barOf(point, windowStart, to);
        if (bar === undefined) continue;
        byTime.set(bar.eventTime, bar);
      }
      const bars = [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime).slice(-limit);
      return { bars };
    },
    classifyError: classifyFortytwoError,
  };
}
