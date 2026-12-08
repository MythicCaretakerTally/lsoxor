// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 实时 K 线落盘：把 live 订阅收到的收盘 K 线写进 `cache/bars.sqlite`。
 *
 * 盯盘与执行会话共用这一条写路径。缓存写入按序列节流，避免 1m 订阅每来一根
 * 就排队一次 SQLite 写；失败只告警，缓存本身可以从上游重拉。
 *
 * @module dsh-invest/host/trading/live-bar-recorder
 */

import type { BarsDiskCache } from '../feed/bars-cache.ts';
import type { FeedBar } from '../feed/index.ts';
import { velaTimeframe } from '../../shared/invest/timeframe.ts';

export interface LiveBarQuery {
  readonly venue: string;
  readonly ticker: string;
  readonly timeframe: string;
}

export interface LiveBarRecorderOptions {
  readonly cache: () => Pick<BarsDiskCache, 'write'>;
  readonly now?: () => number;
  /** 同一序列两次写入的最小间隔；缺省 60 秒。 */
  readonly intervalMs?: number;
  readonly warn?: (message: string) => void;
}

export interface LiveBarRecorder {
  /** 写入一批已经收盘（或已被更晚一根替代）的 K 线。 */
  record(query: LiveBarQuery, bars: readonly FeedBar[]): void;
}

const DEFAULT_INTERVAL_MS = 60_000;

function keyOf(query: LiveBarQuery): string {
  return `${query.venue}|${query.ticker}|${velaTimeframe(query.timeframe) ?? query.timeframe}`;
}

export function createLiveBarRecorder(options: LiveBarRecorderOptions): LiveBarRecorder {
  const now = options.now ?? Date.now;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const warn = options.warn ?? (() => {});
  const lastWriteAt = new Map<string, number>();

  return {
    record(query, bars) {
      if (bars.length === 0) return;
      const key = keyOf(query);
      const at = now();
      const last = lastWriteAt.get(key) ?? 0;
      if (last > 0 && at - last < intervalMs) return;
      lastWriteAt.set(key, at);
      void options.cache().write(
        { source: query.venue, symbol: query.ticker, timeframe: velaTimeframe(query.timeframe) ?? query.timeframe },
        bars,
      ).catch((error: unknown) => {
        warn(`写行情缓存失败(${key}):${error instanceof Error ? error.message : String(error)}`);
      });
    },
  };
}
