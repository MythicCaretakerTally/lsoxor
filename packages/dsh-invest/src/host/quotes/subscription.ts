// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 一条「可见行 × 可见列字段」的订阅。
 *
 * 首帧用 `QuoteService.readRows` 出全量快照；之后只对**真推送**的 ticker 持订阅
 * （帧按字段合并），其余按 `refreshSec` 轮询；所有来源合并成一份行状态，按
 * `refreshSec` 节流成**全量快照**（不是 patch —— broker 的 `last` 对迟到者补的
 * 必须是完整一帧）。
 *
 * @module dsh-invest/host/quotes/subscription
 */

import type { QuoteFacet, StreamFacet } from '../../shared/invest/manifest.ts';
import { marketOfKey } from '../../shared/invest/identity.ts';
import { BASE_QUOTE_FIELDS, quoteRowOf, type QuoteReadRow, type QuoteRowInput } from '../../shared/invest/quote.ts';
import type { StreamRequest, StreamTicker } from '../../shared/invest/stream.ts';
import type { WatchlistQuote } from '../../shared/watchlist.ts';
import type { InvestHub } from '../invest/hub/index.ts';
import type { QuoteService } from './service.ts';
import { tickerCellsOf, type TickerField } from './ticker-aggregator.ts';

/** 订阅的构造参数。 */
export interface QuotesSubscriptionOptions {
  /** 可见行(wire 形态):venue/ticker 必有。 */
  readonly rows: readonly QuoteRowInput[];
  readonly fields: readonly string[];
  readonly refreshSec: number;
  readonly workspace?: string;
  readonly facetOf: (venue: string) => QuoteFacet | undefined;
  readonly streamOf: (venue: string) => StreamFacet | undefined;
  readonly hub: Pick<InvestHub, 'subscribe'>;
  readonly quoteService: Pick<QuoteService, 'readRows'>;
  readonly marketOf?: (venue: string, ticker: string) => string | undefined;
  /**
   * 这个 venue 有没有分时数据。
   *
   * 只有日线的场所(例如 SSE 的 ETF)分时价格不会变,按 refreshSec 轮询纯属浪费:
   * 日线本身缓存 60 秒,轮询节奏跟着它走就够了。缺省当作有分时。
   */
  readonly intradayOf?: (venue: string) => boolean;
  readonly schedule: (fn: () => void, ms: number) => () => void;
  readonly now?: () => number;
  readonly emit: (frame: { quotes: readonly WatchlistQuote[] }, meta: { asOf: number }) => void;
  readonly status?: (state: 'live' | 'retrying' | 'down') => void;
  readonly error: (code: string, message: string) => void;
}

/** 订阅句柄。 */
export interface QuotesSubscription {
  stop(): void;
  /** 让轮询分组立即重读一次（推送分组由 Hub 自己重连）。 */
  refresh(): void;
  readonly mode: 'stream' | 'poll';
  readonly intervalMs: number;
}

/** ticker 帧能覆盖的字段 id。 */
const TICKER_FIELD_IDS: ReadonlySet<string> = new Set([
  'price', 'prev-close', 'pct', 'chg', 'open', 'high', 'low', 'volume', 'amount',
]);

interface Group {
  readonly venue: string;
  readonly market?: string;
  readonly rows: readonly QuoteReadRow[];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 按 venue + market 分组；行按对齐键去重。 */
function groupRows(
  rows: readonly QuoteReadRow[],
  marketOf?: (venue: string, ticker: string) => string | undefined,
): Group[] {
  const seen = new Set<string>();
  const groups = new Map<string, { venue: string; market?: string; rows: QuoteReadRow[] }>();
  for (const row of rows) {
    if (seen.has(row.key)) continue;
    seen.add(row.key);
    const venue = row.venue.trim();
    if (venue === '') continue;
    const market = row.market ?? marketOf?.(venue, row.ticker);
    const key = `${venue}\u0000${market ?? ''}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { venue, ...(market === undefined ? {} : { market }), rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()];
}

function supportedFields(fields: readonly string[], declared: readonly string[] | undefined): string[] {
  const allowed = new Set<string>([...BASE_QUOTE_FIELDS, ...(declared ?? [])]);
  return fields.filter((field) => allowed.has(field));
}

/** Hub 的帧可能带 `{ payload }` 信封。 */
function payloadOf(frame: unknown): unknown {
  return typeof frame === 'object' && frame !== null && 'payload' in frame
    ? (frame as { readonly payload?: unknown }).payload
    : frame;
}

/**
 * 表格会读到的行情字段是否一致。
 *
 * `fetchedAt` 每次读取都变，算进来会让增量退化成整帧；表格与详情展示的数据时间
 * 用 `asOf`。`spark`、`name`/`code`/`market`、`cells`、`fieldAsOf` 都要比，否则
 * 单独变化的分时/名称/扩展字段永远推不出去。
 * @param a - 上一份行情。
 * @param b - 新行情。
 * @returns 表格可见字段一致时为 true。
 */
export function sameQuoteForTable(a: WatchlistQuote, b: WatchlistQuote): boolean {
  return a.key === b.key
    && a.code === b.code
    && a.name === b.name
    && a.market === b.market
    && a.price === b.price
    && a.prevClose === b.prevClose
    && a.pct === b.pct
    && a.chg === b.chg
    && a.open === b.open
    && a.high === b.high
    && a.low === b.low
    && a.volume === b.volume
    && a.amount === b.amount
    && a.turnover === b.turnover
    && a.vr === b.vr
    && a.funding === b.funding
    && a.providerId === b.providerId
    && a.asOf === b.asOf
    && a.stale === b.stale
    && sameList(a.spark, b.spark)
    && a.sparkInterval === b.sparkInterval
    && sameList(a.sparkTimes, b.sparkTimes)
    && sameWindows(a.sparkAxis?.windows, b.sparkAxis?.windows)
    && sameMap(a.cells, b.cells)
    && sameMap(a.fieldAsOf, b.fieldAsOf);
}

/** 分时横轴的交易窗口:两段数,比 spark 本身便宜得多。 */
function sameWindows(
  a: NonNullable<WatchlistQuote['sparkAxis']>['windows'] | undefined,
  b: NonNullable<WatchlistQuote['sparkAxis']>['windows'] | undefined,
): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every(([start, end], index) => {
    const other = b[index];
    return other !== undefined && start === other[0] && end === other[1];
  });
}

function sameList(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

function sameMap(a: Readonly<Record<string, unknown>> | undefined, b: Readonly<Record<string, unknown>> | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => a[key] === b[key]);
}

function initialFieldAsOf(
  cells: Partial<Record<TickerField, number>>,
  wanted: ReadonlySet<string>,
  timestamp: number,
): Record<string, number> {
  const out: Record<string, number> = {
    price: timestamp,
    'prev-close': timestamp,
    pct: timestamp,
    chg: timestamp,
  };
  for (const key of ['amount', 'volume', 'open', 'high', 'low'] as const) {
    if (cells[key] !== undefined && wanted.has(key)) out[key] = timestamp;
  }
  return out;
}

function updatedFieldAsOf(
  quote: WatchlistQuote,
  cells: Partial<Record<TickerField, number>>,
  wanted: ReadonlySet<string>,
  timestamp: number,
): Record<string, number> {
  const out = { ...(quote.fieldAsOf ?? {}) };
  const mark = (field: string, present: boolean): void => {
    if (present) out[field] = timestamp;
  };
  mark('price', cells.price !== undefined);
  mark('prev-close', cells.prevClose !== undefined);
  mark('pct', cells.pct !== undefined);
  mark('chg', cells.chg !== undefined);
  for (const key of ['amount', 'volume', 'open', 'high', 'low'] as const) {
    mark(key, cells[key] !== undefined && wanted.has(key));
  }
  return out;
}

/** 从一帧 ticker 建首条 quote；没有价格时 undefined。 */
function quoteOfTicker(
  row: QuoteReadRow,
  ticker: string,
  venue: string,
  cells: Partial<Record<TickerField, number>>,
  supported: readonly string[],
  timestamp: number,
  now: number,
): WatchlistQuote | undefined {
  const price = cells.price;
  if (price === undefined) return undefined;
  const wanted = new Set(supported);
  const prevClose = cells.prevClose
    ?? (cells.pct !== undefined && cells.pct !== -100 ? price / (1 + cells.pct / 100) : price);
  const pct = cells.pct ?? (prevClose === 0 ? 0 : ((price - prevClose) / prevClose) * 100);
  const chg = cells.chg ?? price - prevClose;
  const extras: Record<string, number> = {};
  for (const key of ['open', 'high', 'low'] as const) {
    const value = cells[key];
    if (value !== undefined && wanted.has(key)) extras[key] = value;
  }
  return {
    key: row.key,
    venue,
    ticker,
    price,
    prevClose,
    pct,
    chg,
    ...(cells.amount === undefined || !wanted.has('amount') ? {} : { amount: cells.amount }),
    ...(cells.volume === undefined || !wanted.has('volume') ? {} : { volume: cells.volume }),
    ...(cells.open === undefined || !wanted.has('open') ? {} : { open: cells.open }),
    ...(cells.high === undefined || !wanted.has('high') ? {} : { high: cells.high }),
    ...(cells.low === undefined || !wanted.has('low') ? {} : { low: cells.low }),
    ...(Object.keys(extras).length === 0 ? {} : { cells: extras }),
    fieldAsOf: initialFieldAsOf(cells, wanted, timestamp),
    providerId: venue,
    asOf: timestamp,
    fetchedAt: now,
    stale: false,
  };
}

/** 把一帧 ticker 的字段并进已有 quote。 */
function mergeTicker(
  quote: WatchlistQuote,
  cells: Partial<Record<TickerField, number>>,
  supported: readonly string[],
  timestamp: number,
  now: number,
): WatchlistQuote {
  const wanted = new Set(supported);
  const extras: Record<string, number | string> = { ...quote.cells };
  for (const key of ['open', 'high', 'low'] as const) {
    const value = cells[key];
    if (value !== undefined && wanted.has(key)) extras[key] = value;
  }
  return {
    ...quote,
    ...(cells.price === undefined ? {} : { price: cells.price }),
    ...(cells.prevClose === undefined ? {} : { prevClose: cells.prevClose }),
    ...(cells.pct === undefined ? {} : { pct: cells.pct }),
    ...(cells.chg === undefined ? {} : { chg: cells.chg }),
    ...(cells.amount === undefined || !wanted.has('amount') ? {} : { amount: cells.amount }),
    ...(cells.volume === undefined || !wanted.has('volume') ? {} : { volume: cells.volume }),
    ...(cells.open === undefined || !wanted.has('open') ? {} : { open: cells.open }),
    ...(cells.high === undefined || !wanted.has('high') ? {} : { high: cells.high }),
    ...(cells.low === undefined || !wanted.has('low') ? {} : { low: cells.low }),
    ...(Object.keys(extras).length === 0 ? {} : { cells: extras }),
    fieldAsOf: updatedFieldAsOf(quote, cells, wanted, timestamp),
    asOf: timestamp,
    fetchedAt: now,
    stale: false,
  };
}

/**
 * 造一条订阅。
 * @param options - 行、字段、上游与回调。
 * @returns 句柄；`stop()` 后不再发帧。
 */
/** 只有日线时的轮询节奏;与 `bar-quotes` 的日线缓存 TTL 对齐。 */
const DAILY_ONLY_POLL_MS = 60_000;

export function createQuotesSubscription(options: QuotesSubscriptionOptions): QuotesSubscription {
  const now = options.now ?? Date.now;
  const intervalMs = options.refreshSec * 1_000;
  const fields = [...new Set(options.fields)].sort();
  /*
   * 唯一的拆串点：结构化字段优先，缺的从 `id` 拆一次。之后分组与订阅只读
   * `venue`/`ticker`。
   */
  const rows = options.rows.flatMap((row) => {
    const next = quoteRowOf(row);
    return next === undefined ? [] : [next];
  });
  const groups = groupRows(rows, options.marketOf);
  const states = new Map<string, WatchlistQuote>();
  const cleanups = new Set<() => void>();
  const pollNow: Array<() => void> = [];
  let stopped = false;
  let reportedError = false;
  let dirty = false;
  let emitTimer: (() => void) | undefined;
  let lastEmitAt = 0;

  const stopTimer = (): void => {
    emitTimer?.();
    emitTimer = undefined;
  };

  const emitNow = (): void => {
    if (stopped || states.size === 0) return;
    lastEmitAt = now();
    dirty = false;
    options.emit({ quotes: [...states.values()] }, { asOf: now() });
  };

  const scheduleEmit = (): void => {
    if (stopped || !dirty || emitTimer !== undefined) return;
    const wait = Math.max(0, lastEmitAt + intervalMs - now());
    emitTimer = options.schedule(() => {
      emitTimer = undefined;
      if (!dirty) return;
      emitNow();
    }, wait);
  };

  const markChanged = (): void => {
    dirty = true;
    scheduleEmit();
  };

  /**
   * 首帧按分组到达就发。
   *
   * `scheduleEmit` 的 `refreshSec` 节流是给稳定之后的推送用的；首屏等不起
   * 「最慢的一家」，所以这里不套那一拍。同一轮微任务里完成的组仍合并成一帧。
   */
  let seedEmitQueued = false;
  const emitSeed = (): void => {
    if (stopped || seedEmitQueued) return;
    seedEmitQueued = true;
    queueMicrotask(() => {
      seedEmitQueued = false;
      if (!stopped) emitNow();
    });
  };

  const merge = (quotes: readonly WatchlistQuote[]): boolean => {
    let changed = false;
    for (const quote of quotes) {
      const id = quote.key;
      const prev = states.get(id);
      if (prev === undefined || !sameQuoteForTable(prev, quote)) {
        states.set(id, quote);
        changed = true;
      }
    }
    return changed;
  };

  const readGroup = async (
    group: Group,
    supported: readonly string[],
  ): Promise<{ readonly ok: boolean; readonly changed: boolean; readonly message?: string }> => {
    try {
      const result = await options.quoteService.readRows(group.rows, {
        fields: supported,
        ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
      });
      if (stopped) return { ok: false, changed: false };
      if (!result.ok) return { ok: false, changed: false, message: result.message };
      return { ok: true, changed: merge(result.quotes) };
    } catch (error) {
      return { ok: false, changed: false, message: messageOf(error) };
    }
  };

  const startPoll = (group: Group, supported: readonly string[]): void => {
    const cadence = options.intradayOf?.(group.venue) === false
      ? Math.max(intervalMs, DAILY_ONLY_POLL_MS)
      : intervalMs;
    let cancel: (() => void) | undefined;
    let inFlight = false;
    const run = async (): Promise<void> => {
      cancel?.();
      cancel = undefined;
      if (stopped || inFlight) return;
      inFlight = true;
      const outcome = await readGroup(group, supported);
      inFlight = false;
      if (stopped) return;
      if (outcome.changed) markChanged();
      if (!outcome.ok && states.size === 0 && !reportedError) {
        reportedError = true;
        options.error('upstream-error', `报价源 ${group.venue} 不可用`);
      }
      cancel = options.schedule(() => { void run(); }, cadence);
    };
    pollNow.push(() => { void run(); });
    cleanups.add(() => { cancel?.(); });
    cancel = options.schedule(() => { void run(); }, cadence);
  };

  const startTicker = async (group: Group, row: QuoteReadRow, supported: readonly string[]): Promise<void> => {
    const ticker = row.ticker.trim();
    const market = row.market ?? options.marketOf?.(group.venue, ticker);
    const identity = market === undefined ? undefined : marketOfKey(market);
    if (identity === undefined) {
      /* 市场身份未知就不发订阅：这组退回轮询，不拿 `spot` 冒充它的家族。 */
      if (!stopped) startPollOnce(group, supported);
      return;
    }
    const request: StreamRequest = {
      ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
      series: {
        venue: group.venue,
        family: identity.family,
        symbol: ticker,
        timeframe: '1m',
        ...(identity.contract === undefined ? {} : { contract: identity.contract }),
      },
      channel: 'ticker',
    };
    try {
      const handle = await options.hub.subscribe(group.venue, request, {
        push(payload) {
          if (stopped) return true;
          const frame = payloadOf(payload) as StreamTicker;
          if (typeof frame !== 'object' || frame === null) return true;
          const cells = tickerCellsOf(frame);
          const at = typeof frame.timestamp === 'number' && Number.isFinite(frame.timestamp)
            ? frame.timestamp
            : now();
          const prev = states.get(row.key);
          const next = prev === undefined
            ? quoteOfTicker(row, ticker, group.venue, cells, supported, at, now())
            : mergeTicker(prev, cells, supported, at, now());
          if (next !== undefined && (prev === undefined || !sameQuoteForTable(prev, next))) {
            states.set(row.key, next);
            markChanged();
          }
          return true;
        },
        status(state) {
          if (!stopped) options.status?.(state);
        },
        error(failure) {
          if (!stopped) options.error(failure.code, failure.message);
        },
      });
      if (stopped) {
        handle.stop();
        return;
      }
      cleanups.add(() => { handle.stop(); });
    } catch {
      // 推不了就退回轮询（没有 facet 时读路径仍会走 aggregator/bars）。
      if (!stopped) startPollOnce(group, supported);
    }
  };

  const polling = new Set<string>();
  const startPollOnce = (group: Group, supported: readonly string[]): void => {
    const key = `${group.venue}\u0000${group.market ?? ''}`;
    if (polling.has(key)) return;
    polling.add(key);
    startPoll(group, supported);
  };

  const start = (group: Group): void => {
    const facet = options.facetOf(group.venue);
    const supported = supportedFields(fields, facet?.caps.fields);
    const stream = options.streamOf(group.venue);
    const ticker = stream?.caps.channels.includes('ticker') === true
      && (stream.caps.channelPush?.ticker ?? stream.caps.push) === true;
    const pushable = ticker && (facet === undefined || supported.every((field) => TICKER_FIELD_IDS.has(field)));
    if (pushable) {
      for (const row of group.rows) void startTicker(group, row, supported);
      return;
    }
    startPollOnce(group, supported);
  };

  /**
   * 首屏：每个分组各自读种、各自发帧、各自接上后续节奏。
   *
   * 三件事必须互不等待：慢的一家不挡快的一家；快的一家也不必等到全部就位
   * 才开始自己的轮询/推送。
   */
  const run = async (): Promise<void> => {
    if (groups.length === 0) {
      if (!reportedError) {
        reportedError = true;
        options.error('upstream-error', '没有可读取的报价源');
      }
      return;
    }
    const outcomes = await Promise.all(groups.map(async (group) => {
      /*
       * 首帧要**全字段**：切面不支持的字段（spark/均价）还可能由兜底路径给。
       * 后续 poll 才按切面能力收窄（见 `start`）。
       */
      const outcome = await readGroup(group, fields);
      if (stopped) return outcome;
      if (outcome.changed) emitSeed();
      start(group);
      return outcome;
    }));
    if (stopped) return;
    if (outcomes.every((outcome) => !outcome.ok) && states.size === 0 && !reportedError) {
      reportedError = true;
      options.error('upstream-error', outcomes.at(-1)?.message ?? '所有报价源都没有返回这批标的');
    }
  };
  void run();

  const mode: 'stream' | 'poll' = groups.some((group) => {
    const facet = options.facetOf(group.venue);
    const supported = supportedFields(fields, facet?.caps.fields);
    const stream = options.streamOf(group.venue);
    return stream?.caps.channels.includes('ticker') === true
      && (stream.caps.channelPush?.ticker ?? stream.caps.push) === true
      && (facet === undefined || supported.every((field) => TICKER_FIELD_IDS.has(field)));
  }) ? 'stream' : 'poll';

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      stopTimer();
      for (const cleanup of [...cleanups]) {
        try {
          cleanup();
        } catch {
          // 一个清理失败不能带走其余上游。
        }
      }
      cleanups.clear();
      pollNow.length = 0;
      states.clear();
    },
    refresh() {
      for (const poll of pollNow) poll();
    },
    mode,
    intervalMs,
  };
}
