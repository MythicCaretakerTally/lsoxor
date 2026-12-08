// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选报价 kind：`workspace + sorted(rows) + fields` → 宿主侧轮询合并。
 *
 * 旧路径是每个页面自己 `GET /watchlist/quotes`：两个页面 = 两倍请求，后台标签页
 * 也照发。收编之后**一个身份只查一次上游**，多个订阅者共用一帧；节奏由客户端给的
 * `refreshSec` 决定，作为宿主侧的**下限**（宿主不会比它更快，上游更慢时如实更慢）。
 *
 * 身份同时含可见列字段：两个窗口行相同、列不同，不能共用一条只带一侧字段的上游。
 *
 * @module dsh-invest/host/mux/kinds/quotes
 */

import { instrumentRefKey } from '../../../shared/invest/identity.ts';
import type { WatchlistQuote, WatchlistQuoteResult } from '../../../shared/watchlist.ts';
import { WATCHLIST_LIMITS } from '../../../shared/watchlist.ts';
import {
  ROW_CONTRACT_FIELDS,
  isQuoteFieldId,
  type QuoteRowInput,
} from '../../../shared/invest/quote.ts';
import type { KindInfo } from '../../../shared/mux/wire.ts';
import type { MuxPlanner } from '../broker.ts';
import type { MuxHandle, MuxSink } from '../server.ts';
import { sameQuoteForTable } from '../../quotes/subscription.ts';

/** kind 目录项。 */
export const QUOTES_KIND_INFO: KindInfo = {
  id: 'quotes',
  title: { zh: '自选报价', en: 'Quotes' },
  key: 'structured',
  delivery: 'latest',
  version: 2,
};

/** 归一后的 key。 */
export interface QuotesKey {
  /** 可见行(wire 形态):venue/ticker 必有。 */
  readonly rows: readonly QuoteRowInput[];
  /** 请求字段；含行契约四字段。 */
  readonly fields: readonly string[];
  /** 客户端要的最小推送间隔（秒）；宿主不会比它更快。 */
  readonly refreshSec: number;
  /** 只要增量帧；不参与身份。 */
  readonly delta?: true;
}

/** 订阅工厂的入参：planner 只提供窗口与回调，上游由工厂注入。 */
export interface QuotesSubscriptionInput {
  readonly rows: readonly QuoteRowInput[];
  readonly fields: readonly string[];
  readonly refreshSec: number;
  readonly workspace?: string;
  readonly emit: (frame: { quotes: readonly WatchlistQuote[] }, meta: { asOf: number }) => void;
  readonly status?: (state: 'live' | 'retrying' | 'down') => void;
  readonly error: (code: string, message: string) => void;
}

/** 订阅工厂的句柄。 */
export interface QuotesSubscriptionHandle {
  stop(): void;
  refresh?(): void;
  readonly mode: 'stream' | 'poll';
  readonly intervalMs: number;
}

/** 订阅工厂。 */
export type QuotesSubscriptionFactory = (input: QuotesSubscriptionInput) => QuotesSubscriptionHandle;

/** 构造参数。 */
export interface QuotesPlannerOptions {
  /** 按浏览器会话解析工作区；报价 egress/cache 需要，不参与身份语义。 */
  readonly workspaceOf?: (sessionId: string | undefined) => Promise<string | undefined>;
  /** 读一批报价；没有 `openSubscription` 时的轮询回退。 */
  readonly readRows?: (
    rows: readonly QuoteRowInput[],
    fields: readonly string[],
    options: { readonly workspace?: string },
  ) => Promise<WatchlistQuoteResult>;
  /** 订阅工厂；生产实现是 `createQuotesSubscription`。 */
  readonly openSubscription?: QuotesSubscriptionFactory;
  /** 推送间隔的绝对下限（毫秒）；只用来让测试不必真的等 5 秒。 */
  readonly minIntervalMs?: number;
}

/** 造一个 `bad-args`：server 会把它折成一条 `err(bad-args)`。 */
function badArgs(message: string): never {
  throw Object.assign(new Error(message), { code: 'bad-args' });
}

/** 失败消息的文本投影。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `refreshSec` 的值域：与两个子插件的偏好一致（1..300 秒）。 */
const REFRESH_SEC_MIN = 1;
const REFRESH_SEC_MAX = 300;
const DEFAULT_REFRESH_SEC = 5;

/** `rows` 形式：按结构拼出的对齐键去重。 */
function normalizeRows(raw: unknown): QuoteRowInput[] {
  if (!Array.isArray(raw) || raw.length === 0) badArgs('rows 必须是非空数组');
  const byKey = new Map<string, QuoteRowInput>();
  for (const value of raw) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) badArgs('rows 只能包含对象');
    const item = value as Record<string, unknown>;
    const venue = typeof item['venue'] === 'string' ? item['venue'].trim() : '';
    const ticker = typeof item['ticker'] === 'string' ? item['ticker'].trim() : '';
    if (venue === '') badArgs('rows[].venue 必须是非空字符串');
    if (ticker === '') badArgs('rows[].ticker 必须是非空字符串');
    const rawMarket = item['market'];
    if (rawMarket !== undefined && (typeof rawMarket !== 'string' || rawMarket.trim() === '')) {
      badArgs('rows[].market 必须是非空字符串');
    }
    const market = rawMarket?.trim();
    const row: QuoteRowInput = {
      venue,
      ticker,
      ...(market === undefined ? {} : { market }),
    };
    const key = instrumentRefKey(row);
    if (!byKey.has(key)) byKey.set(key, row);
  }
  if (byKey.size > WATCHLIST_LIMITS.quoteBatch) {
    badArgs(`一次最多查 ${String(WATCHLIST_LIMITS.quoteBatch)} 只标的`);
  }
  return [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row);
}

/** 请求字段：并上行契约。 */
function normalizeFields(raw: unknown): string[] {
  let requested: string[] = [];
  if (raw !== undefined) {
    if (!Array.isArray(raw)) badArgs('fields 必须是数组');
    if (raw.length > WATCHLIST_LIMITS.quoteFields) {
      badArgs(`一次最多 ${String(WATCHLIST_LIMITS.quoteFields)} 个列字段`);
    }
    for (const value of raw) {
      if (!isQuoteFieldId(value)) badArgs(`字段 id 不合法:${String(value)}`);
      requested.push(value);
    }
  }
  const fields = [...new Set([...ROW_CONTRACT_FIELDS, ...requested])].sort();
  if (fields.length > WATCHLIST_LIMITS.quoteFields + ROW_CONTRACT_FIELDS.length) {
    badArgs('字段过多');
  }
  return fields;
}

/**
 * 归一 quotes 的 key。
 *
 * `rows` 按对齐键去重并排序，`fields` 去重排序：顺序进身份会让同一批标的换序就变成
 * 另一条上游。
 * @param raw - 客户端给的原始值。
 * @returns 规整后的 key；非法时抛 `bad-args`。
 */
export function normalizeQuotesKey(raw: unknown): QuotesKey {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) badArgs('key 必须是对象');
  const row = raw as Record<string, unknown>;
  const rows = normalizeRows(row['rows']);
  const fields = normalizeFields(row['fields']);
  const rawRefresh = row['refreshSec'];
  if (rawRefresh !== undefined && (typeof rawRefresh !== 'number' || !Number.isFinite(rawRefresh))) {
    badArgs('refreshSec 必须是数字');
  }
  const refreshSec = rawRefresh === undefined
    ? DEFAULT_REFRESH_SEC
    : Math.min(REFRESH_SEC_MAX, Math.max(REFRESH_SEC_MIN, Math.round(rawRefresh)));
  const delta = row['delta'];
  if (delta !== undefined && delta !== true) badArgs('delta 只能是 true');
  return { rows, fields, refreshSec, ...(delta === true ? { delta: true as const } : {}) };
}

/**
 * 把完整行情帧投影成增量帧。
 *
 * 每个订阅者一份：首帧完整，之后只带表格字段变化了的行。`seq/base` 让客户端
 * 发现漏帧并重订阅。上游漏掉某一行时保持上一份，不发删除。
 * @returns 投影函数；输入不是行情帧时原样返回。
 */
export function createQuotesDeltaProjector(): (payload: unknown) => unknown {
  let last: Map<string, WatchlistQuote> | undefined;
  let seq = 0;
  return (payload) => {
    if (typeof payload !== 'object' || payload === null) return payload;
    const quotes = (payload as Record<string, unknown>)['quotes'];
    if (!Array.isArray(quotes)) return payload;
    const list = quotes as readonly WatchlistQuote[];
    if (last === undefined) {
      last = new Map(list.map((quote) => [quote.key, quote]));
      seq = 0;
      return { quotes: list, seq };
    }
    const upsert = list.filter((quote) => {
      const previous = last?.get(quote.key);
      return previous === undefined || !sameQuoteForTable(previous, quote);
    });
    for (const quote of upsert) last.set(quote.key, quote);
    const base = seq;
    seq += 1;
    return { delta: { upsert }, base, seq };
  };
}

/**
 * 造 quotes 规划器。
 * @param options - 作用域解析、读取面与节奏下限。
 * @returns 规划器。
 */
export function createQuotesPlanner(options: QuotesPlannerOptions): MuxPlanner {
  return async (request) => {
    const key = normalizeQuotesKey(request.key);
    let workspace: string | undefined;
    try {
      workspace = await options.workspaceOf?.(request.sessionId);
    } catch {
      workspace = undefined;
    }
    const intervalMs = Math.max(
      options.minIntervalMs ?? 0,
      key.refreshSec * 1_000,
    );
    const identity = [
      'quotes',
      workspace ?? '',
      String(intervalMs),
      key.rows.map((row) => instrumentRefKey(row)).join(','),
      key.fields.join(','),
    ].join('\u0000');

    return {
      identity,
      ...(key.delta === true ? { project: createQuotesDeltaProjector() } : {}),
      open: async (sink: MuxSink): Promise<MuxHandle> => {
        if (options.openSubscription !== undefined) {
          const handle = options.openSubscription({
            rows: key.rows,
            fields: key.fields,
            refreshSec: key.refreshSec,
            ...(workspace === undefined ? {} : { workspace }),
            emit: (frame, meta) => { sink.push(frame, meta); },
            status: (state) => sink.status(state),
            error: (code, message) => sink.error(code, message),
          });
          return {
            stop: () => handle.stop(),
            ...(handle.refresh === undefined ? {} : { refresh: () => { handle.refresh?.(); } }),
            mode: handle.mode,
            intervalMs: handle.intervalMs,
          };
        }
        if (options.readRows === undefined) {
          throw Object.assign(new Error('quotes planner 需要 openSubscription 或 readRows'), { code: 'internal' });
        }
        const readRows = options.readRows;
        let stopped = false;
        let inFlight = false;
        let timer: ReturnType<typeof setInterval> | undefined;

        const readOnce = async (): Promise<void> => {
          // 上游比设置慢时**跳过**这一拍，而不是并发再发一次：慢就该如实慢。
          if (stopped || inFlight) return;
          inFlight = true;
          try {
            const result = await readRows(
              key.rows,
              key.fields,
              workspace === undefined ? {} : { workspace },
            );
            if (stopped) return;
            if (result.ok) {
              sink.push({ quotes: result.quotes } satisfies { quotes: readonly WatchlistQuote[] }, { asOf: Date.now() });
              return;
            }
            // 报价读失败是一条可重试的帧：订阅还在，下一拍可能就恢复。
            sink.error('upstream-error', result.message);
          } catch (error) {
            if (!stopped) sink.error('upstream-error', messageOf(error));
          } finally {
            inFlight = false;
          }
        };

        // 先读一次（首屏已由 HTTP 给过，这一帧是订阅后的第一份后续快照），再按节奏轮询。
        void readOnce();
        timer = setInterval(() => { void readOnce(); }, intervalMs);
        (timer as { unref?: () => void }).unref?.();

        return {
          stop: () => {
            if (stopped) return;
            stopped = true;
            if (timer !== undefined) clearInterval(timer);
            timer = undefined;
          },
          refresh: () => { void readOnce(); },
          mode: 'poll',
          intervalMs,
        };
      },
    };
  };
}
