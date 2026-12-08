// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 分时的后端 watch：开盘时为标的订 1m bars，把**已收盘**的 bar 交给
 * `LiveBarRecorder` 落盘。前端不聚合、不写库。
 *
 * 触发点是一次 1m 历史读（分时首屏/重读）；同一标的一条订阅；会话结束或 TTL
 * 到了就停。订阅与落盘都由调用方注入，测试不碰网络。
 *
 * @module dsh-invest/host/invest/intraday-watch
 */

import { sessionAt } from '../../shared/venue-session.ts';
import type { VenueClock } from '../../shared/venue-clock.ts';
import type { FeedBar } from '../feed/index.ts';
import type { LiveBarEvent } from '../feed/live.ts';

/** 一次 watch 查询。 */
export interface IntradayWatchQuery {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly type?: string;
  /** 工作区（订阅/落盘的端口可能按工作区分开）。 */
  readonly workspace?: string;
}

/** 构造参数。 */
export interface IntradayWatchOptions {
  /** 订阅 1m bars；返回退订。 */
  readonly subscribe: (
    query: { readonly venue: string; readonly ticker: string; readonly timeframe: string; readonly market?: string; readonly workspace?: string },
    onBar: (event: LiveBarEvent) => void,
  ) => { stop(): void };
  /** 落盘（走 `LiveBarRecorder`）。 */
  readonly record: (
    query: { readonly venue: string; readonly ticker: string; readonly timeframe: string },
    bars: readonly FeedBar[],
  ) => void;
  /** venue 时钟；没有就只读历史。 */
  readonly clockOf: (venue: string) => VenueClock | undefined;
  /** 这个 venue 有没有 1m bars 通道；没有就不起 watch。 */
  readonly hasBars?: (venue: string) => boolean;
  readonly now?: () => number;
  /** 没有新请求后保留多久；缺省 10 分钟。 */
  readonly ttlMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => () => void;
  readonly warn?: (message: string) => void;
}

/** watch 面。 */
export interface IntradayWatch {
  /** 确保这个标的在盯；已盯则续 TTL。 */
  watch(query: IntradayWatchQuery): void;
  /** 停掉全部（插件卸载）。 */
  stopAll(): void;
  /** 当前盯着的标的数（诊断/测试）。 */
  size(): number;
}

const DEFAULT_TTL_MS = 10 * 60_000;
const MINUTE = 60_000;

function keyOf(query: IntradayWatchQuery): string {
  return `${query.venue}\u0000${query.ticker}`;
}

/**
 * 造一个分时 watch。
 * @param options - 订阅、落盘、时钟与定时器。
 * @returns watch 面。
 */
export function createIntradayWatch(options: IntradayWatchOptions): IntradayWatch {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const setTimer = options.setTimer ?? ((fn, ms) => {
    const timer = setTimeout(fn, ms);
    (timer as { unref?: () => void }).unref?.();
    return () => { clearTimeout(timer); };
  });
  const warn = options.warn ?? (() => {});
  const active = new Map<string, { stop: () => void; cancel: () => void }>();

  const stop = (key: string): void => {
    const entry = active.get(key);
    if (entry === undefined) return;
    active.delete(key);
    entry.cancel();
    try {
      entry.stop();
    } catch {
      // 退订失败只影响这条 watch；不让清理链断掉。
    }
  };

  const start = (query: IntradayWatchQuery): void => {
    if (options.hasBars?.(query.venue) === false) return;
    const clock = options.clockOf(query.venue);
    const session = sessionAt(clock, now());
    if (session === undefined || !session.open) return;
    const key = keyOf(query);
    const subscription = options.subscribe(
      {
        venue: query.venue,
        ticker: query.ticker,
        timeframe: '1',
        ...(query.workspace === undefined ? {} : { workspace: query.workspace }),
      },
      (event) => {
        /*
         * 只落已收盘的 bar：形成中的那根还在变，落盘由下一次收盘帧/历史读负责。
         * 上游轮询没有 closed 信号时，用「bar 的时间早于当前分钟」兜底。
         */
        const currentMinute = Math.floor(now() / MINUTE) * MINUTE;
        if (!event.closed && event.bar.time + MINUTE > currentMinute) return;
        options.record(
          { venue: query.venue, ticker: query.ticker, timeframe: '1' },
          [event.bar],
        );
      },
    );
    const untilClose = Math.max(1_000, session.end - now());
    const cancelClose = setTimer(() => stop(key), untilClose);
    const cancelTtl = setTimer(() => stop(key), ttlMs);
    active.set(key, {
      stop: () => subscription.stop(),
      cancel: () => { cancelClose(); cancelTtl(); },
    });
  };

  return {
    watch(query) {
      if (active.has(keyOf(query))) return;
      try {
        start(query);
      } catch (error) {
        warn(`分时 watch 启动失败(${query.venue}:${query.ticker}):${error instanceof Error ? error.message : String(error)}`);
      }
    },
    stopAll() {
      for (const key of [...active.keys()]) stop(key);
    },
    size() {
      return active.size;
    },
  };
}
