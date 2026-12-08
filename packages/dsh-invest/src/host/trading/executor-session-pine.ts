// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话内 Pine 信号的求值器。
 *
 * 一条 feed 就是一个 `(venue, ticker, market?, timeframe)` 的实时订阅；同一 feed 上
 * 挂多个触发器的脚本。补历史与实时帧共用 `liveRegistry`，所以这里不新建上游。
 *
 * 只在**收盘** bar 上求值：流式源的 `closed`，或出现更晚的一根。第一轮补历史/priming
 * 只播种，不补发历史切换；重启/换脚本/重新 arm 都把基线推到最新 bar。
 *
 * @module dsh-invest/host/trading/executor-session-pine
 */

import type { PendingExecutorEvent } from 'dsh-invest-executor';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import type { ExecutorSessionHandle } from 'dsh-invest-executor-session';
import type { IndicatorBar } from '../../shared/indicator/engine.ts';
import { canonicalTimeframe } from '../../shared/market/time.ts';
import { velaTimeframe } from '../../shared/invest/timeframe.ts';
import type { FeedBar } from '../feed/index.ts';
import type { LiveBars, LiveSubscription } from '../feed/live.ts';
import { foldTriggers, type TriggerState } from './executor-session-triggers.ts';
import { foldScripts, type SessionScript } from './executor-session-scripts.ts';
import { stateTransitions } from './signal-script.ts';

/** 一条 feed 的行情身份；全部是结构化字段。 */
export interface PineFeedQuery {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly timeframe: string;
  readonly session?: 'regular' | 'extended';
}

/** 一次脚本运行的结果；失败码直接进 `market/watch-degraded`。 */
export type PineRunResult =
  | { readonly ok: true; readonly values: readonly (number | null)[]; readonly plot: string }
  | {
    readonly ok: false;
    readonly code: 'engine-missing' | 'script-error' | 'script-no-output';
    readonly message?: string;
  };

export interface PineSignalWatchDeps {
  /** 共享实时源；与浏览器/会话行情走同一条 `liveRegistry`。 */
  readonly live: () => Pick<LiveBars, 'subscribe'>;
  /** 补历史；走宿主行情缓存。 */
  readonly readBars: (query: PineFeedQuery, limit: number) => Promise<readonly FeedBar[]>;
  /** 跑脚本并选出 plot；引擎实现留在组装处，核心不认识 Pine。 */
  readonly runScript: (
    script: SessionScript,
    plot: string,
    bars: readonly IndicatorBar[],
    signal: AbortSignal,
  ) => Promise<PineRunResult>;
  /** 一次触发；宿主负责准入、落盘与投递。 */
  readonly fire: (
    executorSessionId: string,
    input: {
      readonly triggerId: string;
      readonly occurrenceKey: string;
      readonly evidence: Readonly<Record<string, unknown>>;
    },
  ) => Promise<unknown>;
  readonly journal?: (executorSessionId: string, event: PendingExecutorEvent) => Promise<void> | undefined;
  readonly watchAppend: (executorSessionId: string, listener: (event: ExecutorEvent) => void) => () => void;
  readonly warn?: (message: string) => void;
}

export interface PineSignalWatch {
  attach(handle: ExecutorSessionHandle): void;
  detach(executorSessionId: string): void;
  dispose(): void;
}

const HISTORY_BARS = 300;
const MAX_FEEDS = 64;
const MAX_RUN_CACHE = 8;
const RUN_TIMEOUT_MS = 5_000;
const MAX_TRANSITIONS = 50;

interface Feed {
  readonly key: string;
  readonly query: PineFeedQuery;
  readonly subscription: LiveSubscription;
  readonly buffer: Map<number, FeedBar>;
  latest: number;
  seeded: boolean;
  priming: boolean;
  readonly triggers: Set<string>;
  queue: Promise<void>;
  readonly runs: Map<string, PineRunResult>;
  readonly warned: Set<string>;
}

interface Attached {
  readonly handle: ExecutorSessionHandle;
  readonly feeds: Map<string, Feed>;
  triggers: Map<string, TriggerState>;
  scripts: Map<string, SessionScript>;
  baselines: Map<string, number>;
  readonly warned: Set<string>;
  unsubscribe?: () => void;
  timer?: ReturnType<typeof setTimeout>;
  loading: boolean;
  pending: boolean;
  closed: boolean;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null
    ? value as Record<string, unknown>
    : undefined;
}

function feedKeyOf(query: PineFeedQuery): string {
  return [query.venue, query.ticker, query.market ?? '', query.timeframe, query.session ?? 'regular'].join('\u0000');
}

function labelOf(query: PineFeedQuery): string {
  return `pine:${query.venue}:${query.ticker}:${query.timeframe}`;
}

function indicatorBarOf(bar: FeedBar): IndicatorBar {
  return {
    time: bar.time,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
  };
}

function stateLabel(state: -1 | 0 | 1): 'long' | 'short' | 'flat' {
  return state > 0 ? 'long' : state < 0 ? 'short' : 'flat';
}

/**
 * 造求值器。
 * @param deps - 实时源、历史、引擎、触发与诊断端口。
 * @returns 与 `executor-session-market` 同生命周期的 attach/detach 面。
 */
export function createPineSignalWatch(deps: PineSignalWatchDeps): PineSignalWatch {
  const sessions = new Map<string, Attached>();
  const warn = deps.warn ?? (() => {});

  function journal(executorSessionId: string, event: PendingExecutorEvent): void {
    if (deps.journal === undefined) return;
    try {
      void deps.journal(executorSessionId, event)?.catch((error: unknown) => {
        warn(`[pine] journal failed(${executorSessionId}):${error instanceof Error ? error.message : String(error)}`);
      });
    } catch (error) {
      warn(`[pine] journal failed(${executorSessionId}):${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function degrade(attached: Attached, key: string, watchId: string, reason: string): void {
    const scoped = `${watchId}\u0000${key}`;
    if (attached.warned.has(scoped)) return;
    attached.warned.add(scoped);
    warn(`[pine] ${watchId} ${key}: ${reason}`);
    journal(attached.handle.id, {
      v: 2,
      type: 'market/watch-degraded',
      data: { watchId: watchId.slice(0, 200), mode: 'push', reason: reason.replace(/\s+/gu, ' ').slice(0, 200) },
    });
  }

  function upsert(feed: Feed, bar: FeedBar): void {
    if (!Number.isFinite(bar.time)) return;
    feed.buffer.set(bar.time, bar);
    if (bar.time > feed.latest) feed.latest = bar.time;
    if (feed.buffer.size <= HISTORY_BARS * 2) return;
    for (const time of [...feed.buffer.keys()].sort((left, right) => left - right).slice(0, feed.buffer.size - HISTORY_BARS)) {
      feed.buffer.delete(time);
    }
  }

  function sortedBars(feed: Feed, through?: number): FeedBar[] {
    const bars = [...feed.buffer.values()]
      .filter((bar) => through === undefined || bar.time <= through)
      .sort((left, right) => left.time - right.time);
    return bars.length > HISTORY_BARS ? bars.slice(-HISTORY_BARS) : bars;
  }

  async function runWithTimeout(
    script: SessionScript,
    plot: string,
    bars: readonly IndicatorBar[],
  ): Promise<PineRunResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<PineRunResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ ok: false, code: 'script-error', message: 'timeout' });
      }, RUN_TIMEOUT_MS);
      (timer as { unref?: () => void }).unref?.();
    });
    try {
      return await Promise.race([deps.runScript(script, plot, bars, controller.signal), timeout]);
    } catch (error) {
      return { ok: false, code: 'script-error', message: error instanceof Error ? error.message : String(error) };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async function evaluate(attached: Attached, feed: Feed, triggerId: string, through: number): Promise<void> {
    if (attached.closed) return;
    const state = attached.triggers.get(triggerId);
    if (state === undefined || state.closed || !state.armed || state.definition?.kind !== 'market.pine') return;
    const params = state.definition.params;
    const scriptId = text(params['scriptId']);
    if (scriptId === undefined) return;
    const script = attached.scripts.get(scriptId);
    if (script === undefined) {
      degrade(attached, 'script-missing', `pine:${triggerId}`, 'script-missing');
      attached.baselines.set(triggerId, through);
      return;
    }
    const plot = text(params['plot']) ?? script.plot;
    const last = attached.baselines.get(triggerId) ?? feed.latest;
    if (through <= last) return;
    const bars = sortedBars(feed, through);
    if (bars.length === 0) {
      attached.baselines.set(triggerId, through);
      return;
    }
    const cacheKey = [script.scriptId, String(script.revision), plot, String(through)].join('\u0000');
    let run = feed.runs.get(cacheKey);
    if (run === undefined) {
      run = await runWithTimeout(script, plot, bars.map(indicatorBarOf));
      feed.runs.set(cacheKey, run);
      if (feed.runs.size > MAX_RUN_CACHE) {
        const oldest = feed.runs.keys().next().value;
        if (oldest !== undefined) feed.runs.delete(oldest);
      }
    }
    if (attached.closed) return;
    if (!run.ok) {
      const detail = run.message === undefined ? run.code : `${run.code}: ${run.message}`;
      degrade(attached, `${run.code}:${String(script.revision)}`, `pine:${triggerId}`, detail);
      attached.baselines.set(triggerId, through);
      return;
    }
    if (run.plot.toLowerCase() !== plot.toLowerCase()) {
      degrade(attached, `plot-fallback:${String(script.revision)}`, `pine:${triggerId}`,
        `plot ${plot} not found; using ${run.plot}`);
    }
    const points = stateTransitions({
      bars: bars.map(indicatorBarOf),
      values: run.values,
      after: last,
      through,
    }).slice(-MAX_TRANSITIONS);
    for (const point of points) {
      const at = point.bar.time;
      try {
        await deps.fire(attached.handle.id, {
          triggerId,
          occurrenceKey: String(at),
          evidence: {
            scriptId: script.scriptId,
            scriptRevision: script.revision,
            plot: run.plot,
            state: stateLabel(point.state),
            value: point.value,
            close: point.bar.close,
            barTime: at,
            timeframe: feed.query.timeframe,
            venue: feed.query.venue,
            ticker: feed.query.ticker,
            ...(feed.query.market === undefined ? {} : { market: feed.query.market }),
          },
        });
      } catch (error) {
        warn(`[pine] fire failed(${attached.handle.id}/${triggerId}):${error instanceof Error ? error.message : String(error)}`);
      }
    }
    attached.baselines.set(triggerId, through);
  }

  function enqueue(attached: Attached, feed: Feed, triggerId: string, through: number): void {
    feed.queue = feed.queue
      .then(() => evaluate(attached, feed, triggerId, through))
      .catch((error: unknown) => {
        warn(`[pine] evaluate failed(${attached.handle.id}/${triggerId}):${error instanceof Error ? error.message : String(error)}`);
      });
  }

  function onBar(attached: Attached, feed: Feed, event: { readonly bar: FeedBar; readonly closed: boolean }): void {
    if (attached.closed) return;
    const bar = event.bar;
    const newer = bar.time > feed.latest;
    upsert(feed, bar);
    if (!feed.seeded) {
      if (feed.priming) return;
      // 第一轮 live 批次（轮询首拉/流式补发）只播种：不拿历史开 turn。
      feed.priming = true;
      queueMicrotask(() => {
        feed.priming = false;
        if (feed.seeded) return;
        feed.seeded = true;
        for (const triggerId of feed.triggers) attached.baselines.set(triggerId, feed.latest);
      });
      return;
    }
    if (!event.closed && !newer) return;
    const through = event.closed ? bar.time : bar.time - 1;
    for (const triggerId of [...feed.triggers]) enqueue(attached, feed, triggerId, through);
  }

  async function seed(attached: Attached, feed: Feed): Promise<void> {
    try {
      const rows = await deps.readBars(feed.query, HISTORY_BARS);
      if (rows.length === 0) return;
      for (const bar of rows) upsert(feed, bar);
      feed.seeded = true;
      for (const triggerId of feed.triggers) attached.baselines.set(triggerId, feed.latest);
    } catch (error) {
      degrade(attached, 'history', labelOf(feed.query),
        `history-unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function openFeed(attached: Attached, key: string, query: PineFeedQuery): Feed | undefined {
    if (attached.feeds.size >= MAX_FEEDS) {
      degrade(attached, 'too-many-feeds', labelOf(query), 'too-many-feeds');
      return undefined;
    }
    let created: Feed | undefined;
    let subscription: LiveSubscription;
    const liveTimeframe = velaTimeframe(query.timeframe);
    if (liveTimeframe === undefined) {
      degrade(attached, 'timeframe', labelOf(query), `bad-timeframe:${query.timeframe}`);
      return undefined;
    }
    try {
      subscription = deps.live().subscribe({ ...query, timeframe: liveTimeframe }, (event) => {
        if (created !== undefined) onBar(attached, created, event);
      });
    } catch (error) {
      degrade(attached, 'feed', labelOf(query),
        `feed-unavailable: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
    created = {
      key,
      query,
      subscription,
      buffer: new Map(),
      latest: 0,
      seeded: false,
      priming: false,
      triggers: new Set(),
      queue: Promise.resolve(),
      runs: new Map(),
      warned: new Set(),
    };
    attached.feeds.set(key, created);
    journal(attached.handle.id, {
      v: 2, type: 'market/watch-opened', data: { watchId: labelOf(query).slice(0, 200), mode: 'push' },
    });
    void seed(attached, created);
    return created;
  }

  function stopFeed(attached: Attached, feed: Feed, reason: string): void {
    try {
      feed.subscription.stop();
    } catch (error) {
      warn(`[pine] stop feed failed(${feed.key}):${error instanceof Error ? error.message : String(error)}`);
    }
    attached.feeds.delete(feed.key);
    journal(attached.handle.id, {
      v: 2, type: 'market/watch-closed', data: { watchId: labelOf(feed.query).slice(0, 200), reason },
    });
  }

  function reconcile(attached: Attached): void {
    if (attached.closed) return;
    const desired = new Map<string, { query: PineFeedQuery; triggerIds: string[] }>();
    for (const state of attached.triggers.values()) {
      if (!state.armed || state.closed || state.definition?.kind !== 'market.pine') continue;
      const params = state.definition.params;
      const scriptId = text(params['scriptId']);
      const venue = text(params['venue']);
      const ticker = text(params['ticker']);
      const rawTimeframe = text(params['timeframe']);
      const timeframe = rawTimeframe === undefined ? undefined : canonicalTimeframe(rawTimeframe);
      if (scriptId === undefined || venue === undefined || ticker === undefined || timeframe === undefined) continue;
      if (!attached.scripts.has(scriptId)) {
        degrade(attached, 'script-missing', `pine:${state.triggerId}`, 'script-missing');
        continue;
      }
      const market = text(params['market']);
      const session = params['session'];
      const query: PineFeedQuery = {
        venue,
        ticker,
        ...(market === undefined ? {} : { market }),
        timeframe,
        ...(session === 'regular' || session === 'extended' ? { session } : {}),
      };
      const key = feedKeyOf(query);
      const entry = desired.get(key);
      if (entry === undefined) desired.set(key, { query, triggerIds: [state.triggerId] });
      else entry.triggerIds.push(state.triggerId);
    }
    for (const feed of [...attached.feeds.values()]) {
      if (!desired.has(feed.key)) stopFeed(attached, feed, 'reconciled');
    }
    for (const [key, entry] of desired) {
      const feed = attached.feeds.get(key) ?? openFeed(attached, key, entry.query);
      if (feed === undefined) continue;
      const wanted = new Set(entry.triggerIds);
      for (const triggerId of [...feed.triggers]) {
        if (!wanted.has(triggerId)) feed.triggers.delete(triggerId);
      }
      for (const triggerId of wanted) {
        feed.triggers.add(triggerId);
        if (!attached.baselines.has(triggerId)) attached.baselines.set(triggerId, feed.latest);
      }
    }
  }

  async function reload(attached: Attached): Promise<void> {
    if (attached.closed) return;
    if (attached.loading) {
      attached.pending = true;
      return;
    }
    attached.loading = true;
    try {
      const events: ExecutorEvent[] = [];
      for await (const event of attached.handle.events()) events.push(event);
      attached.triggers = foldTriggers(events);
      attached.scripts = foldScripts(events);
      reconcile(attached);
    } catch (error) {
      warn(`[pine] reload failed(${attached.handle.id}):${error instanceof Error ? error.message : String(error)}`);
    } finally {
      attached.loading = false;
      if (attached.pending && !attached.closed) {
        attached.pending = false;
        schedule(attached);
      }
    }
  }

  function schedule(attached: Attached): void {
    if (attached.closed || attached.timer !== undefined) return;
    attached.timer = setTimeout(() => {
      attached.timer = undefined;
      void reload(attached);
    }, 0);
    (attached.timer as { unref?: () => void }).unref?.();
  }

  function onEvent(attached: Attached, event: ExecutorEvent): void {
    if (attached.closed) return;
    if (event.type === 'session/stopped' || event.type === 'session/failed') {
      detach(attached.handle.id);
      return;
    }
    /*
     * 只对会改变脚本/触发器状态的事件重读日志。trigger/fired、inject/* 与
     * market/watch-* 都是求值器自己写的，跟着重读会形成「写一条 → 重读 → 再写」的环。
     */
    if (event.type !== 'trigger/defined' && event.type !== 'trigger/armed'
      && event.type !== 'trigger/disarmed' && event.type !== 'trigger/rebased'
      && event.type !== 'script/written' && event.type !== 'script/removed') return;
    const data = record(event.data);
    if (event.type === 'trigger/rebased' || event.type === 'trigger/disarmed') {
      const triggerId = data === undefined ? undefined : text(data['triggerId']);
      if (triggerId !== undefined) attached.baselines.delete(triggerId);
    }
    if (event.type === 'script/written' || event.type === 'script/removed') {
      const scriptId = data === undefined ? undefined : text(data['scriptId']);
      if (scriptId !== undefined) {
        for (const state of attached.triggers.values()) {
          if (state.definition?.kind === 'market.pine' && state.definition.params['scriptId'] === scriptId) {
            attached.baselines.delete(state.triggerId);
          }
        }
      }
    }
    schedule(attached);
  }

  function detach(executorSessionId: string): void {
    const attached = sessions.get(executorSessionId);
    if (attached === undefined) return;
    attached.closed = true;
    sessions.delete(executorSessionId);
    if (attached.timer !== undefined) clearTimeout(attached.timer);
    attached.timer = undefined;
    attached.unsubscribe?.();
    attached.unsubscribe = undefined;
    for (const feed of [...attached.feeds.values()]) stopFeed(attached, feed, 'detached');
    attached.baselines.clear();
  }

  return {
    attach(handle) {
      if (sessions.has(handle.id)) return;
      const attached: Attached = {
        handle,
        feeds: new Map(),
        triggers: new Map(),
        scripts: new Map(),
        baselines: new Map(),
        warned: new Set(),
        loading: false,
        pending: false,
        closed: false,
      };
      sessions.set(handle.id, attached);
      try {
        attached.unsubscribe = deps.watchAppend(handle.id, (event) => { onEvent(attached, event); });
      } catch (error) {
        warn(`[pine] watch append failed(${handle.id}):${error instanceof Error ? error.message : String(error)}`);
      }
      void reload(attached);
    },
    detach,
    dispose() {
      for (const id of [...sessions.keys()]) detach(id);
    },
  };
}
