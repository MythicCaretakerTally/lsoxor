// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.investMarketWatch` 的实现：把结构化订阅折成核心已有的实时源。
 *
 * 这里不建连接、不做重连：`subscribe` 端口由 `apply` 用 `liveSourceFor(root)`
 * 提供，因此与 executor 盯盘/浏览器推送共享同一条上游。`read` 走 `feed.bars`，
 * 给 arm 播种与状态页用。
 *
 * @module dsh-invest/host/invest/market-watch
 */

import type { FeedBar } from '../feed/index.ts';
import type { VenueInfo } from '../../shared/invest/projection.ts';
import { velaTimeframe } from '../../shared/invest/timeframe.ts';
import { canonicalTimeframe, type Timeframe } from '../../shared/market/time.ts';
import {
  type InvestMarketWatch,
  type InvestMarketWatchEvent,
  type InvestMarketWatchHandle,
  type InvestMarketWatchSubject,
  type MarketWatchSupport,
  type MarketWatchTimeframe,
  type MarketWatchTransport,
} from '../../shared/invest/market-watch.ts';

/** 一次上游读取。端口由 core 注入。 */
export interface MarketWatchReadQuery {
  readonly venue: string;
  /** 规范市场键；缺省时由行情面按 ticker 形状推断。 */
  readonly market?: string;
  readonly ticker: string;
  /** Vela 写法；由本模块翻译。 */
  readonly timeframe: string;
  readonly session?: 'regular' | 'extended';
}

/** 一帧上游事件。 */
export interface MarketWatchLiveEvent {
  readonly bar: FeedBar;
  readonly closed: boolean;
  readonly transport: MarketWatchTransport;
}

/** 构造参数。 */
export interface InvestMarketWatchDeps {
  readonly venues: () => readonly VenueInfo[];
  readonly defaultRoot: () => string;
  readonly read: (
    query: MarketWatchReadQuery,
    root: string,
    limit: number,
  ) => Promise<{ readonly bars: readonly FeedBar[]; readonly asOf: number; readonly stale?: boolean }>;
  readonly subscribe: (
    query: MarketWatchReadQuery,
    root: string,
    onEvent: (event: MarketWatchLiveEvent) => void,
    signal?: AbortSignal,
  ) => InvestMarketWatchHandle;
}

/** 行情订阅面的稳定错误码。 */
export class MarketWatchError extends Error {
  constructor(
    readonly code: 'bad-args' | 'not-covered' | 'unavailable',
    message: string,
  ) {
    super(message);
    this.name = 'MarketWatchError';
  }
}

/** 是否是能解析的周期。 */
export function isMarketWatchTimeframe(value: unknown): value is MarketWatchTimeframe {
  return canonicalTimeframe(value) !== undefined;
}

/** 周期有没有 Vela 写法；没有就是 bad-args。 */
function velaOf(subject: InvestMarketWatchSubject): string {
  const vela = velaTimeframe(subject.timeframe);
  if (vela === undefined) {
    throw new MarketWatchError('bad-args', `不支持的周期 ${String(subject.timeframe)}`);
  }
  return vela;
}

/** 该 venue 的 caps 是否包含这个周期。 */
function capsSupport(info: VenueInfo, timeframe: Timeframe): boolean {
  const stream = info.caps.stream?.timeframes;
  const history = info.caps.history?.timeframes;
  if (stream === undefined && history === undefined) return true;
  return stream?.includes(timeframe) === true || history?.includes(timeframe) === true;
}

/** 一次校验。 */
function supportOf(venues: readonly VenueInfo[], subject: InvestMarketWatchSubject): MarketWatchSupport {
  const timeframe = canonicalTimeframe(subject.timeframe);
  if (timeframe === undefined) {
    return { ok: false, code: 'bad-args', message: `不支持的周期 ${subject.timeframe}` };
  }
  if (subject.venue.trim() === '' || subject.ticker.trim() === '') {
    return { ok: false, code: 'bad-args', message: 'venue / ticker 不能为空' };
  }
  const info = venues.find((one) => one.id === subject.venue);
  if (info === undefined) {
    return { ok: false, code: 'not-covered', message: `没有注册 venue ${subject.venue}` };
  }
  if (!capsSupport(info, timeframe)) {
    return { ok: false, code: 'not-covered', message: `${subject.venue} 不支持周期 ${subject.timeframe}` };
  }
  return { ok: true };
}

/**
 * 造行情订阅面。
 * @param deps - venue 投影与两个取数端口。
 * @returns 服务。
 */
export function createInvestMarketWatch(deps: InvestMarketWatchDeps): InvestMarketWatch {
  const rootOf = (workspace: string | undefined): string => workspace ?? deps.defaultRoot();
  const queryOf = (subject: InvestMarketWatchSubject, timeframe: string): MarketWatchReadQuery => ({
    venue: subject.venue,
    ...(subject.market === undefined ? {} : { market: subject.market }),
    ticker: subject.ticker,
    timeframe,
    ...(subject.session === undefined ? {} : { session: subject.session }),
  });

  return {
    async read(subject, options = {}) {
      const vela = velaOf(subject);
      const limit = Math.max(2, Math.floor(options.limit ?? 2));
      try {
        const result = await deps.read(queryOf(subject, vela), rootOf(options.workspace), limit);
        return {
          bars: result.bars,
          asOf: result.asOf,
          ...(result.stale === true ? { stale: true as const } : {}),
        };
      } catch (error) {
        if (error instanceof MarketWatchError) throw error;
        throw new MarketWatchError('unavailable', error instanceof Error ? error.message : String(error));
      }
    },

    supports(subject) {
      return supportOf(deps.venues(), subject);
    },

    subscribe(subject, onEvent, options = {}) {
      const vela = velaOf(subject);
      try {
        const handle = deps.subscribe(
          queryOf(subject, vela),
          rootOf(options.workspace),
          (event: MarketWatchLiveEvent) => {
            const next: InvestMarketWatchEvent = {
              subject,
              bar: event.bar,
              closed: event.closed,
              transport: event.transport,
            };
            onEvent(next);
          },
        );
        if (options.signal !== undefined) {
          if (options.signal.aborted) handle.stop();
          else options.signal.addEventListener('abort', () => { handle.stop(); }, { once: true });
        }
        return handle;
      } catch (error) {
        if (error instanceof MarketWatchError) throw error;
        throw new MarketWatchError('unavailable', error instanceof Error ? error.message : String(error));
      }
    },
  };
}
