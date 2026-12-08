// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话的行情适配：`header.accounts[].instruments` → live 订阅 → `host.onBar`。
 *
 * 事实来源是 header 的出生事实（`ComposedAccount.instruments`），不随持仓变化，
 * 所以这里没有 `positionsOf`、没有定时重读，也不写 `market/stream/*` 事件 —— 日志里
 * 没有这类记录，会话看到的世界只有 bar 与 loop 自己写的 cycle/step。
 *
 * 同一个 `(venue,ticker,timeframe)` 在多个会话之间共用一条上游订阅（轮询源按会话
 * 复制会成倍打上游），每个会话各自维护播种进度。
 *
 * @module dsh-invest/host/trading/executor-session-market-
 */

import type { PendingExecutorEvent } from 'dsh-invest-executor';
import type { InboundBar, MarketSeries } from 'dsh-invest-executor-loop';
import type { ExecutorSessionHandle } from 'dsh-invest-executor-session';
import type { ComposedAccount } from 'dsh-invest-executor-session-format';
import type { FeedBar } from '../feed/index.ts';
import type { LiveBars, LiveSubscription } from '../feed/live.ts';
import { tickerOf } from '../feed/live.ts';
import { timeframeMsOf } from '../../shared/timeframe.ts';
import { canonicalTimeframe } from '../../shared/market/time.ts';
import { velaTimeframe } from '../../shared/invest/timeframe.ts';

export interface ExecutorSessionMarketOptions {
  /** 共享的实时源（与浏览器推送、盯盘共用一条上游）。 */
  live(): Pick<LiveBars, 'subscribe'>;
  /** 投一根新 bar 进会话循环；返回 false 表示那个会话当前没有 loop（终态/未 attach）。 */
  host: { onBar(executorSessionId: string, bar: InboundBar): boolean };
  /** 把 watch 事实写进会话日志；缺席 = 只喂 loop，不落 watch 事件。 */
  journal?(executorSessionId: string, event: PendingExecutorEvent): Promise<void> | undefined;
  /** 订阅的周期（契约写法）；缺省 1m（与 clock 默认的 60s 对齐）。 */
  readonly timeframe?: string;
  /** 把收盘 K 线写进行情缓存；与盯盘共用同一条节流写路径。 */
  readonly persistBars?: (query: { readonly venue: string; readonly ticker: string; readonly timeframe: string; readonly market?: string }, bars: readonly FeedBar[]) => void;
  readonly warn?: (message: string) => void;
}

export interface ExecutorSessionMarket {
  attach(handle: ExecutorSessionHandle): void;
  detach(executorSessionId: string): void;
  /** 同步读：loop 的 observe step 每个 turn 调用一次；没 attach 的会话是空表。 */
  seriesOf(executorSessionId: string): readonly MarketSeries[];
  dispose(): void;
}

interface Listener {
  readonly instrument: string;
  /** 已经喂过的最新 bar 时间；同一时间的重复回调必须丢掉（轮询每次重发最近 300 根）。 */
  lastTime: number;
  seeded: boolean;
  /**
   * 第一轮回调是一整批历史（轮询实现一次回 300 根）。用 microtask 划批：
   * 同一同步批次内只推进 lastTime，批次结束后才把新 bar 交出去。
   */
  priming: boolean;
  /** priming 批次里被丢掉的 bar 数；批次结束写一条 watch-truncated。 */
  skipped: number;
}

interface Subscription {
  readonly key: string;
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly timeframe: string;
  readonly live: LiveSubscription;
  readonly listeners: Map<string, Listener>;
  /** 已经交给 recorder 的最新 bar 时间。 */
  latestRecorded: number;
  /** recorder 的节流由共享实例做，这里不再维护时间戳。 */
}

interface Attached {
  readonly series: readonly MarketSeries[];
}

function keyOf(venue: string, ticker: string, timeframe: string, market?: string): string {
  return market === undefined || market === ''
    ? `${venue}|${ticker}|${timeframe}`
    : `${venue}|${market}|${ticker}|${timeframe}`;
}

/**
 * 账户声明里能真正订阅的 series：跳过空 venue/空 instrument（手写的 handle 可能带），
 * 并按订阅键去重 —— 两个账户点名同一标的只需要一条上游。同键不同写法（`BTC/USDT`
 * 与 `BTCUSDT`）归并到先出现的那条，否则一条上游会被记成两根 bar。
 */
function seriesOfAccounts(
  accounts: readonly ComposedAccount[],
  timeframe: string,
): MarketSeries[] {
  const series: MarketSeries[] = [];
  const seen = new Set<string>();
  for (const account of accounts) {
    if (account.venue === '') continue;
    for (const instrument of account.instruments) {
      const ticker = tickerOf(instrument.ticker);
      if (ticker === '') continue;
      const key = keyOf(instrument.venue, ticker, timeframe, instrument.market);
      if (seen.has(key)) continue;
      seen.add(key);
      series.push({
        venue: instrument.venue,
        instrument: instrument.ticker,
        timeframe,
        ...(instrument.market === undefined ? {} : { market: instrument.market }),
      });
    }
  }
  return series;
}

export function createExecutorSessionMarket(
  options: ExecutorSessionMarketOptions,
): ExecutorSessionMarket {
  const timeframe = canonicalTimeframe(options.timeframe ?? '1m') ?? '1m';
  const warn = options.warn ?? (() => {});
  const sessions = new Map<string, Attached>();
  const subscriptions = new Map<string, Subscription>();
  const warned = new Set<string>();
  let disposed = false;

  function journal(executorSessionId: string, event: PendingExecutorEvent): void {
    if (options.journal === undefined) return;
    try {
      void options.journal(executorSessionId, event)?.catch((error: unknown) => {
        warn(`写 watch 事件失败(${executorSessionId})：${error instanceof Error ? error.message : String(error)}`);
      });
    } catch (error) {
      warn(`写 watch 事件失败(${executorSessionId})：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function warnOnce(key: string, message: string): void {
    if (warned.has(key)) return;
    warned.add(key);
    warn(message);
  }

  function feed(
    subscription: Subscription,
    event: { readonly time: number; readonly open: number; readonly high: number; readonly low: number; readonly close: number; readonly volume?: number },
  ): void {
    for (const [executorSessionId, listener] of subscription.listeners) {
      // 第一根只用来播种：否则启动瞬间会拿一整批历史开一个 turn。
      if (!listener.seeded) {
        listener.seeded = true;
        listener.priming = true;
        listener.lastTime = Math.max(listener.lastTime, event.time);
        queueMicrotask(() => {
          listener.priming = false;
          if (listener.skipped > 0) {
            journal(executorSessionId, {
              v: 2, type: 'market/watch-truncated',
              data: { watchId: subscription.key, skipped: listener.skipped },
            });
            listener.skipped = 0;
          }
        });
        continue;
      }
      if (listener.priming) {
        listener.skipped += 1;
        listener.lastTime = Math.max(listener.lastTime, event.time);
        continue;
      }
      if (event.time <= listener.lastTime) continue;
      const expected = timeframeMsOf(subscription.timeframe) ?? 60_000;
      if (listener.lastTime > 0 && event.time - listener.lastTime > expected * 1.5) {
        const missing = Math.max(1, Math.round((event.time - listener.lastTime) / expected) - 1);
        journal(executorSessionId, {
          v: 2,
          type: 'market/gap',
          data: { from: listener.lastTime, to: event.time, missingBars: missing, watchId: subscription.key },
        });
      }
      listener.lastTime = event.time;
      journal(executorSessionId, {
        v: 2,
        type: 'market/observation',
        data: { watchId: subscription.key, at: event.time },
      });
      options.host.onBar(executorSessionId, {
        venue: subscription.venue,
        instrument: listener.instrument,
        timeframe: subscription.timeframe,
        time: event.time,
        open: event.open,
        high: event.high,
        low: event.low,
        close: event.close,
        ...(event.volume === undefined ? {} : { volume: event.volume }),
      });
    }
  }

  function dropListener(subscription: Subscription, executorSessionId: string): void {
    subscription.listeners.delete(executorSessionId);
    if (subscription.listeners.size === 0) {
      subscription.live.stop();
      subscriptions.delete(subscription.key);
    }
  }

  function record(subscription: Subscription, event: FeedBar & { readonly time: number }, closed: boolean): void {
    if (options.persistBars === undefined) return;
    const newer = event.time > subscription.latestRecorded;
    if (!closed && !newer) return;
    subscription.latestRecorded = Math.max(subscription.latestRecorded, event.time);
    options.persistBars(
      {
        venue: subscription.venue,
        ticker: subscription.ticker,
        timeframe: subscription.timeframe,
        ...(subscription.market === undefined ? {} : { market: subscription.market }),
      },
      [{ time: event.time, open: event.open, high: event.high, low: event.low, close: event.close, ...(event.volume === undefined ? {} : { volume: event.volume }) }],
    );
  }

  function subscribe(key: string, series: MarketSeries, executorSessionId: string): boolean {
    let subscription = subscriptions.get(key);
    if (subscription === undefined) {
      const ticker = tickerOf(series.instrument);
      if (ticker === '') return false;
      let live: LiveSubscription;
      const liveTimeframe = velaTimeframe(series.timeframe);
      if (liveTimeframe === undefined) {
        warnOnce(key, `订阅行情失败(${key})：不支持的周期 ${series.timeframe}`);
        return false;
      }
      try {
        live = options.live().subscribe(
          {
            venue: series.venue,
            ticker,
            timeframe: liveTimeframe,
            ...(series.market === undefined ? {} : { market: series.market }),
          },
          (event) => {
            const current = subscriptions.get(key);
            if (current === undefined) return;
            record(current, event.bar, event.closed);
            feed(current, {
              time: event.bar.time,
              open: event.bar.open,
              high: event.bar.high,
              low: event.bar.low,
              close: event.bar.close,
              ...(event.bar.volume === undefined ? {} : { volume: event.bar.volume }),
            });
          },
        );
      } catch (error) {
        // 一个 venue 订阅不上不该带走整条会话：其余标的继续喂，失败只报一次。
        const reason = error instanceof Error ? error.message : String(error);
        warnOnce(key, `订阅行情失败(${key})：${reason}`);
        journal(executorSessionId, {
          v: 2, type: 'market/watch-degraded',
          data: { watchId: key, mode: 'push', reason: reason.slice(0, 200) },
        });
        return false;
      }
      subscription = {
        key,
        venue: series.venue,
        ticker,
        ...(series.market === undefined ? {} : { market: series.market }),
        timeframe: series.timeframe,
        live,
        listeners: new Map(),
        latestRecorded: 0,
      };
      subscriptions.set(key, subscription);
    }
    if (!subscription.listeners.has(executorSessionId)) {
      subscription.listeners.set(executorSessionId, {
        instrument: series.instrument,
        lastTime: 0,
        seeded: false,
        priming: false,
        skipped: 0,
      });
    }
    return true;
  }

  return {
    attach(handle) {
      if (disposed) return;
      if (sessions.has(handle.id)) return;
      const series = Object.freeze(seriesOfAccounts(handle.header.accounts, timeframe));
      sessions.set(handle.id, { series });
      for (const entry of series) {
        const key = keyOf(entry.venue, tickerOf(entry.instrument), entry.timeframe, entry.market);
        if (!subscribe(key, entry, handle.id)) continue;
        journal(handle.id, { v: 2, type: 'market/watch-opened', data: { watchId: key, mode: 'push' } });
      }
    },
    detach(executorSessionId) {
      const attached = sessions.get(executorSessionId);
      sessions.delete(executorSessionId);
      if (attached !== undefined) {
        for (const entry of attached.series) {
          journal(executorSessionId, {
            v: 2, type: 'market/watch-closed',
            data: { watchId: keyOf(entry.venue, tickerOf(entry.instrument), entry.timeframe, entry.market), reason: 'detached' },
          });
        }
      }
      for (const subscription of [...subscriptions.values()]) {
        dropListener(subscription, executorSessionId);
      }
    },
    seriesOf(executorSessionId) {
      return sessions.get(executorSessionId)?.series ?? [];
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const subscription of subscriptions.values()) subscription.live.stop();
      subscriptions.clear();
      sessions.clear();
    },
  };
}
