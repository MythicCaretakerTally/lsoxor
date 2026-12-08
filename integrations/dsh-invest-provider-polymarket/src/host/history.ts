// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 历史 K 线:概率序列 → 按窗口切片的点 → 桶内 OHLC。
 *
 * 上游的两个硬约束决定了这一层的形状:
 *
 *  1. `prices-history` 只接受 `startTs`/`endTs`,且跨度 **≤15 天**(超了回 400)。
 *     所以任何一次读取都按 15 天切片;切片从 `to` 往**过去**走,先拿到紧邻 `to`
 *     的那一段 —— 图表的回溯分页正是这么一页页往前接的。
 *  2. 上游没有 K 线、也没有成交量,只有 `(t, p)` 的点。桶内 OHLC 由
 *     `bucket.ts` 聚出来,`volume` 保持 `undefined`。
 *
 * 空页是合法页:上市前 / 还没成交的市场就是没有点。返回 `{ bars: [] }`(路由
 * 200),不抛错、不放宽窗口去「反正取最新 N 根」。
 *
 * @module dsh-invest-provider-polymarket/host/history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import {
  CLOB_BASE,
  FIDELITY_MINUTES,
  GAMMA_BASE,
  HISTORY_MAX_WINDOWS,
  HISTORY_PAGE_SIZE,
  HISTORY_TIMEFRAMES,
  HISTORY_WINDOW_CONCURRENCY,
  MARKET_KEY,
  PRICES_HISTORY_MAX_WINDOW_SECONDS,
} from '../shared/descriptor.ts';
import { barMsOf, barsOfPoints, pageOfBars } from './bucket.ts';
import { classifyPolymarketError, errorOfStatus, messageOfBody, PolymarketError } from './errors.ts';
import { parsePriceHistory, type PricePoint } from './parse.ts';
import { parseTicker } from './symbol.ts';
import { createTokenResolver, type TokenResolver } from './tokens.ts';
import { pricesHistoryUrl } from './urls.ts';

/** 一个上游请求窗口(秒)。 */
interface Window {
  readonly startSeconds: number;
  readonly endSeconds: number;
}

/** 历史切面的构造参数。 */
export interface HistoryOptions {
  /** CLOB origin(测试/镜像可换)。 */
  readonly base?: string;
  /** Gamma origin(回查 token 用)。 */
  readonly gammaBase?: string;
  /** token 回查器;缺省自建一份(与目录共用的那份由 manifest 传进来)。 */
  readonly resolver?: TokenResolver;
  /** 时钟;测试注入固定值。 */
  readonly now?: () => number;
  /** 单次 fetch 的切片上限。 */
  readonly maxWindows?: number;
  /** 切片请求的并发上限。 */
  readonly concurrency?: number;
  /** 两次 CLOB prices-history 请求之间的最小间隔；0 只用于测试。 */
  readonly minIntervalMs?: number;
  /** 429/5xx 重试的基础退避；0 表示测试里不重试。 */
  readonly retryDelayMs?: number;
  /** 包含当前时间的窗口能复用多久（毫秒）。 */
  readonly openWindowTtlMs?: number;
  /** 缓存窗口条数上限。 */
  readonly cacheEntries?: number;
}

/** 一段 CLOB 概率点，按上游窗口缓存。 */
interface CachedWindow {
  readonly tokenId: string;
  readonly fidelity: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly points: readonly PricePoint[];
  readonly fetchedAt: number;
}

/**
 * 按 15 天上限把窗口切成若干片。
 *
 * 从 `to` 往过去走:这样即使 `maxWindows` 截断了更早的部分,拿到的也一定是
 * 紧邻 `to` 的那一段(回溯分页需要的第一页)。
 * @param from - 窗口起点(epoch 毫秒)。
 * @param to - 窗口终点(epoch 毫秒)。
 * @param maxWindows - 最多切几片。
 * @returns 从新到旧的切片。
 */
export function planWindows(from: number, to: number, maxWindows = HISTORY_MAX_WINDOWS): Window[] {
  const windows: Window[] = [];
  // +1 秒:让落在 `to` 那一刻的点也在窗口里(clob 的参数按秒且闭区间)。
  let endSeconds = Math.floor(to / 1000) + 1;
  const startSecondsLimit = Math.floor(from / 1000);
  const cap = Math.max(1, Math.floor(maxWindows));
  while (windows.length < cap && endSeconds > startSecondsLimit) {
    const startSeconds = Math.max(startSecondsLimit, endSeconds - PRICES_HISTORY_MAX_WINDOW_SECONDS);
    windows.push({ startSeconds, endSeconds });
    endSeconds = startSeconds;
  }
  return windows;
}

/**
 * 受限并发地跑一组异步任务。
 *
 * 不用 `Promise.all` 一次打满:上游是公共端点,24 个切片同时发容易被限速;
 * 顺序也不能丢(切片是有序的,合并时靠时间去重而不是靠数组位置)。
 * @param items - 待处理项。
 * @param limit - 并发上限。
 * @param run - 每一项的处理函数。
 * @returns 与输入同序的结果。
 */
async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) return;
      results[index] = await run(item);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * 读一段概率序列。
 * @param port - 宿主唯一出站面。
 * @param tokenId - CLOB token id。
 * @param window - 15 天内的窗口。
 * @param fidelity - 采样粒度(分钟)。
 * @param base - CLOB origin。
 * @returns 点(未排序)。
 */
async function readWindow(
  port: EgressPort,
  tokenId: string,
  window: Window,
  fidelity: number,
  base: string,
  limit: <T>(run: () => Promise<T>) => Promise<T>,
  retryDelayMs: number,
): Promise<PricePoint[]> {
  const url = pricesHistoryUrl(tokenId, window.startSeconds, window.endSeconds, fidelity, base);
  for (let attempt = 0; ; attempt += 1) {
    const response = await limit(() => port.fetchJson(url));
    if (response.status === 429 || response.status >= 500) {
      if (attempt >= 2 || retryDelayMs <= 0) {
        const error = errorOfStatus(response.status, 'clob prices-history');
        throw error;
      }
      await new Promise((resolve) => { setTimeout(resolve, retryDelayMs * (attempt + 1)); });
      continue;
    }
    if (response.status !== 200) {
      const message = messageOfBody(response.body);
      const error = errorOfStatus(response.status, 'clob prices-history');
      throw message === undefined ? error : new PolymarketError(error.code, `${error.message}:${message}`);
    }
    return parsePriceHistory(response.body);
  }
}

/** 串行节流：所有 prices-history 请求共享一条节奏，避免图表/面板/叠加一起突发。 */
function createLimiter(minIntervalMs: number): <T>(run: () => Promise<T>) => Promise<T> {
  let chain: Promise<unknown> = Promise.resolve();
  let last = 0;
  return <T>(run: () => Promise<T>): Promise<T> => {
    const result = chain.then(async () => {
      if (minIntervalMs > 0) {
        const wait = last + minIntervalMs - Date.now();
        if (wait > 0) await new Promise((resolve) => { setTimeout(resolve, wait); });
      }
      last = Date.now();
      return run();
    });
    chain = result.then(() => undefined, () => undefined);
    return result;
  };
}

/**
 * 历史切面。
 * @param options - origin、token 回查、时钟与并发。
 * @returns `history` 切面。
 */
export function createPolymarketHistory(options: HistoryOptions = {}): HistoryFacet {
  const base = options.base ?? CLOB_BASE;
  const gammaBase = options.gammaBase ?? GAMMA_BASE;
  const resolver = options.resolver ?? createTokenResolver({ base: gammaBase });
  const now = options.now ?? (() => Date.now());
  const maxWindows = options.maxWindows ?? HISTORY_MAX_WINDOWS;
  const concurrency = options.concurrency ?? HISTORY_WINDOW_CONCURRENCY;
  const minIntervalMs = options.minIntervalMs ?? 0;
  const retryDelayMs = options.retryDelayMs ?? 0;
  const throttle = createLimiter(minIntervalMs);
  const openWindowTtlMs = options.openWindowTtlMs ?? 60_000;
  const cacheEntries = Math.max(1, Math.floor(options.cacheEntries ?? 256));
  // 上游窗口边界会随请求时间平移几秒；几秒内的错位仍当作同一段缓存。
  const edgeToleranceSeconds = 5;
  const windowCache = new Map<string, CachedWindow>();
  const windowFlights = new Map<string, { readonly cached: Omit<CachedWindow, 'points' | 'fetchedAt'>; readonly promise: Promise<PricePoint[]> }>();

  const cacheKeyOf = (tokenId: string, fidelity: number, window: Window): string =>
    `${tokenId}\u0000${fidelity}\u0000${window.startSeconds}\u0000${window.endSeconds}`;

  const freshAt = (entry: CachedWindow, at: number): boolean =>
    entry.endSeconds * 1000 <= at || at - entry.fetchedAt <= openWindowTtlMs;

  const covers = (
    entry: { readonly tokenId: string; readonly fidelity: number; readonly startSeconds: number; readonly endSeconds: number },
    tokenId: string,
    fidelity: number,
    window: Window,
  ): boolean => entry.tokenId === tokenId
    && entry.fidelity === fidelity
    && entry.startSeconds <= window.startSeconds + edgeToleranceSeconds
    && entry.endSeconds >= window.endSeconds - edgeToleranceSeconds;

  const cachedCover = (tokenId: string, fidelity: number, window: Window, at: number): CachedWindow | undefined => {
    let best: CachedWindow | undefined;
    for (const entry of windowCache.values()) {
      if (!covers(entry, tokenId, fidelity, window) || !freshAt(entry, at)) continue;
      if (best === undefined || entry.startSeconds > best.startSeconds) best = entry;
    }
    return best;
  };

  const flightCover = (tokenId: string, fidelity: number, window: Window): { readonly promise: Promise<PricePoint[]> } | undefined => {
    for (const entry of windowFlights.values()) {
      if (covers(entry.cached, tokenId, fidelity, window)) return entry;
    }
    return undefined;
  };

  const filterPoints = (points: readonly PricePoint[], window: Window): PricePoint[] =>
    points.filter((point) => point.time >= window.startSeconds * 1000 && point.time <= window.endSeconds * 1000);

  const rememberWindow = (entry: CachedWindow): void => {
    windowCache.set(cacheKeyOf(entry.tokenId, entry.fidelity, entry), entry);
    if (windowCache.size <= cacheEntries) return;
    let oldestKey: string | undefined;
    let oldestAt = Number.POSITIVE_INFINITY;
    for (const [key, value] of windowCache) {
      if (value.fetchedAt < oldestAt) { oldestAt = value.fetchedAt; oldestKey = key; }
    }
    if (oldestKey !== undefined) windowCache.delete(oldestKey);
  };

  const cachedWindowPoints = async (port: EgressPort, tokenId: string, fidelity: number, window: Window, allowCache: boolean): Promise<PricePoint[]> => {
    if (!allowCache) return readWindow(port, tokenId, window, fidelity, base, throttle, retryDelayMs);
    const at = now();
    const hit = cachedCover(tokenId, fidelity, window, at);
    if (hit !== undefined) return filterPoints(hit.points, window);
    const flightHit = flightCover(tokenId, fidelity, window);
    if (flightHit !== undefined) return filterPoints(await flightHit.promise, window);
    const key = cacheKeyOf(tokenId, fidelity, window);
    const cachedMeta = { tokenId, fidelity, startSeconds: window.startSeconds, endSeconds: window.endSeconds };
    const promise = readWindow(port, tokenId, window, fidelity, base, throttle, retryDelayMs)
      .then((points) => {
        rememberWindow({ ...cachedMeta, points, fetchedAt: now() });
        return points;
      })
      .finally(() => { windowFlights.delete(key); });
    windowFlights.set(key, { cached: cachedMeta, promise });
    return promise;
  };

  return {
    caps: {
      markets: [MARKET_KEY],
      timeframes: [...HISTORY_TIMEFRAMES],
      pageSize: HISTORY_PAGE_SIZE,
      adjust: ['none'],
      // 与 Kalshi 同组：预测市场按资产族分组，候选仍由 ticker 语法与 venue 前缀收窄。
      planes: { [MARKET_KEY]: 'prediction' },
      // manifest 的 `fetch` 路径不看 notCoveredStatus;404 在 classifyError 里映射。
    },
    async fetch(q: HistoryQuery, port) {
      const parts = parseTicker(q.series.symbol);
      if (parts === undefined) {
        throw new PolymarketError(
          'not-covered',
          `${q.series.symbol} 不是 polymarket 标的(应为 <marketId> 或 <marketId>.<outcomeIndex>)`,
        );
      }
      const timeframe = q.series.timeframe;
      const barMs = barMsOf(timeframe);
      const fidelity = FIDELITY_MINUTES[timeframe];
      if (barMs === undefined || fidelity === undefined) {
        throw new PolymarketError('not-covered', `polymarket 不提供周期 ${String(timeframe)}`);
      }

      const limit = Math.max(1, Math.floor(q.limit ?? 300));
      const to = Number.isFinite(q.to) ? (q.to as number) : now();
      const from = Number.isFinite(q.from) ? (q.from as number) : to - limit * barMs;
      if (to < from) throw new PolymarketError('bad-args', `窗口起点晚于终点:${String(from)} > ${String(to)}`);

      const resolved = await resolver.resolve(parts.marketId, parts.outcomeIndex, port);
      if (resolved === undefined) {
        throw new PolymarketError('not-covered', `polymarket 没有市场 ${parts.marketId} 的 outcome ${String(parts.outcomeIndex)}`);
      }

      const windows = planWindows(from, to, maxWindows);
      /*
       * 只缓存历史页；`limit <= 2` 是图表实时尾巴，必须每次回上游，不能拿
       * 一分钟前的窗口冒充当前价。
       */
      const cacheable = limit > 2;
      const chunks = await mapLimited(windows, concurrency, (window) =>
        cachedWindowPoints(port, resolved.tokenId, fidelity, window, cacheable));

      // 切片边界可能共享同一秒:按时间去重,后到的覆盖先到的。
      const points = new Map<number, PricePoint>();
      for (const chunk of chunks) {
        for (const point of chunk) points.set(point.time, point);
      }
      const bars: Bar[] = barsOfPoints([...points.values()], timeframe);
      return { bars: pageOfBars(bars, from, to, limit) };
    },
    classifyError: classifyPolymarketError,
  };
}
