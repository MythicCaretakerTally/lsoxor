// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 轮询式的实时行情源。
 *
 * WebSocket 推送已经全部收进 Hub（manifest `stream` 切面）；这里只保留一个
 * 「按间隔读 bars」的退化实现，给没有 stream 切面的源、以及盯盘的兜底使用。
 * 它不再认识 exchange 频道、连接池或重连预算。
 *
 * @module dsh-invest/host/feed/live
 */

import type { FeedBar } from './index.ts';

/** 一次轮询查询。 */
export interface StreamQuery {
  readonly ticker: string;
  readonly timeframe: string;
  /** 多市场 venue 的市场键；缺省由取数层按 ticker 推断。 */
  readonly market?: string;
  readonly limit?: number;
  readonly session?: 'regular' | 'extended';
}

/** ticker 的频道/缓存键形态。 */
export function tickerOf(ticker: string): string {
  return ticker.replace(/[^A-Za-z0-9]/gu, '').toUpperCase();
}

/** 传输方式；轮询实现恒为 `polling`。 */
export type LiveTransport = 'connecting' | 'websocket' | 'polling';

/** 一次读到的 K 线。 */
export interface LiveBarEvent {
  readonly bar: FeedBar;
  /** 轮询没有「上游明确收盘」的信号，恒为 false。 */
  readonly closed: boolean;
  readonly transport: LiveTransport;
}

/** 一次实时订阅。 */
export interface LiveSubscription {
  readonly query: StreamQuery & { readonly venue: string };
  transport(): LiveTransport;
  stop(): void;
}

/** 实时行情入口。 */
export interface LiveBars {
  subscribe(
    query: StreamQuery & { readonly venue: string },
    onBar: (event: LiveBarEvent) => void,
  ): LiveSubscription;
  transports(): readonly {
    readonly venue: string;
    readonly ticker: string;
    readonly timeframe: string;
    readonly transport: LiveTransport;
  }[];
  stopAll(): void;
}

/** WebSocket 客户端最小面；Hub/代理仍用这个结构，轮询实现本身不再连接。 */
export interface LiveSocket {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

/** 轮询源参数。 */
export interface LiveBarsOptions {
  /** 取一段行情。 */
  readonly bars: (query: {
    readonly venue: string;
    readonly ticker: string;
    readonly timeframe: string;
    readonly market?: string;
    readonly limit: number;
    readonly session?: 'regular' | 'extended';
  }) => Promise<readonly FeedBar[]>;
  /** 轮询间隔，缺省 5 秒。 */
  readonly pollIntervalMs?: number;
  /** 诊断出口；每类失败只报一次。 */
  readonly warn?: (message: string) => void;
}

/** 造一个轮询式实时行情源。 */
export function createLiveBars(options: LiveBarsOptions): LiveBars {
  const warn = options.warn ?? (() => {});
  const pollIntervalMs = options.pollIntervalMs ?? 5_000;
  const active = new Set<InternalSubscription>();
  let warned = false;

  interface InternalSubscription {
    readonly query: StreamQuery & { readonly venue: string };
    timer: ReturnType<typeof setInterval> | undefined;
    reading: boolean;
    stopped: boolean;
  }

  const read = async (sub: InternalSubscription, onBar: (event: LiveBarEvent) => void): Promise<void> => {
    if (sub.reading || sub.stopped) return;
    sub.reading = true;
    try {
      const bars = await options.bars({ ...sub.query, limit: sub.query.limit ?? 300 });
      if (sub.stopped) return;
      for (const bar of bars) onBar({ bar, closed: false, transport: 'polling' });
    } catch (error) {
      if (!warned) {
        warned = true;
        warn(`实时行情轮询失败，按 5 秒节奏继续：${error instanceof Error ? error.message : String(error)}`);
      }
    } finally {
      sub.reading = false;
    }
  };

  return {
    subscribe(query, onBar) {
      const sub: InternalSubscription = { query, timer: undefined, reading: false, stopped: false };
      active.add(sub);
      void read(sub, onBar);
      sub.timer = setInterval(() => { void read(sub, onBar); }, pollIntervalMs);
      return {
        query,
        transport: () => 'polling',
        stop() {
          if (sub.stopped) return;
          sub.stopped = true;
          if (sub.timer !== undefined) clearInterval(sub.timer);
          active.delete(sub);
        },
      };
    },
    transports() {
      return [...active].map((sub) => ({
        venue: sub.query.venue,
        ticker: sub.query.ticker,
        timeframe: sub.query.timeframe,
        transport: 'polling' as const,
      }));
    },
    stopAll() {
      for (const sub of [...active]) {
        sub.stopped = true;
        if (sub.timer !== undefined) clearInterval(sub.timer);
      }
      active.clear();
    },
  };
}
