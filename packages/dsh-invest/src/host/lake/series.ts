// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 事实读接口的序列解析：把 Intent（或一个查询）展开成 `SeriesView`。
 *
 * 覆盖只走 `resolveCoverage`（它自己补索引），这里不再算第二套覆盖；
 * 进度/状态仍然是 `projections.ts` 的纯函数的事。
 *
 * 三处刻意的取舍：
 *
 * 1. **带 Intent 的行按 Intent 自己的窗口解析**：`[target.from, targetEnd(tf)]`。
 *    `range` 用冻结的 `to`，`latest` 用冻结的 `resolvedTo`，`follow` 按 tf 追
 *    `lastClosedBar` —— 与 `work.ts` 的 `targetEnd` 同一口径（直接复用，不抄一遍）。
 * 2. **kinds/tfs 是 Intent 与市场能力的交集**：市场没有的族不产行，由 `projectIntent`
 *    记成 `unsupported`；算不出终点的组合（session 装不下该 tf）同样跳过。
 *    空/反向窗口仍然产行（`segments: []`）：那是「没有可下的窗口」，不是「没有这条序列」。
 * 3. **`blockedBy` 不在这里填**。它需要 attempts 与「按 Intent 裁剪」的判定，由读层
 *    （`routes.ts`）统一填 —— 一条序列对一个 Intent 被挡死、对另一个可用是常态，
 *    放进纯粹的序列解析会让这个文件同时读三份事实。
 *
 * @module dsh-invest/host/lake/series
 */

import { readChecks, type CheckRow } from './checks.ts';
import { readCalendar } from './calendar.ts';
import { completionOf, type Completion, type CompletionsFile } from './completions.ts';
import { coverageOf, resolveCoverage, resolveCoverageWithSummary, type CoverageDeps, type CoverageSegment } from './coverage.ts';
import type { Intent, Selector } from './intents.ts';
import { listSeriesDirs, marketKeyOf, seriesIdOf, seriesKeyOf } from './paths.ts';
import type { SeriesView, SeriesWant } from './projections.ts';
import { DATA_KINDS, type DataKind, type LakeCache, type SeriesKey, type SeriesSummary, type Timeframe } from './types.ts';
import { compareTimeframes } from '../../shared/market/time.ts';
import { targetEnd, targetStart } from './work.ts';
import type { Market } from './market.ts';
import type { MarketCalendar } from './venues/types.ts';

/** selector 的服务端解析形状（与路由的 `SelectorInput` 同形，避免反向依赖）。 */
export type ResolvedSelector =
  | { readonly kind: 'list'; readonly symbols: readonly string[] }
  | { readonly kind: 'all' }
  | { readonly kind: 'rank'; readonly rank: number };

/** 序列解析依赖的事实与端口。 */
export interface SeriesResolverDeps {
  readonly root: string;
  readonly cache: LakeCache;
  readonly warn: (message: string) => void;
  /** `venue:marketType` → 市场；未注册返回 `undefined`。 */
  market(venue: string, marketType: string): Market | undefined;
  /** follow 的 `all` / `rank` 每轮重解析。 */
  resolveSeries(request: {
    readonly venue: string;
    readonly marketType: string;
    readonly selector: ResolvedSelector;
  }): Promise<readonly string[]>;
  completions: { read(): Promise<CompletionsFile> };
  now(): number;
}

/** `GET /lake/series` 的通用过滤（不含分页）。 */
export interface SeriesQuery {
  readonly venue?: string;
  readonly marketType?: string;
  readonly symbol?: string;
  readonly kind?: DataKind;
  readonly tf?: Timeframe;
  readonly from?: number;
  readonly to?: number;
}

/** 一页序列行 + 下一页游标（`null` 表示没有下一页）。 */
export interface SeriesPage {
  readonly symbols: readonly string[];
  readonly rows: readonly SeriesView[];
  readonly nextCursor: string | null;
  readonly total: number;
}

/** 一页的可选输入：分页与「缓存里已知的序列」（目录暂时读不出时仍能列出）。 */
export interface SeriesPageOptions {
  readonly limit?: number;
  readonly cursor?: string;
  /** 缓存水位里的序列 id；由调用方从 `listSeries` 取，解析器不反向依赖那个端口。 */
  readonly cached?: readonly SeriesSummary[];
}

/** `seriesForIntent` 的可选参数：分页后的标的子集与已读到的完成事实。 */
export interface SeriesForIntentOptions {
  readonly symbols?: readonly string[];
  readonly completion?: Completion;
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/**
 * 有界并发 map，保持输入顺序。
 *
 * 覆盖解析的主要成本是每个序列的目录/tail IO；5224 条串行 await 会把一条 Intent
 * 的冷读推到十几秒。并发只放在**同一个 Intent 的序列**上，不改变任何事实顺序。
 */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      out[index] = await run(items[index]!);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * 读面的索引租约（毫秒）。
 *
 * 页面每 5 秒轮询一次，一次要问几千条序列的覆盖；每次都把目录重新列一遍（再 stat
 * 每个 part、读 tail 头）是纯浪费 —— 湖自己写的数据会立刻更新索引，租约只影响
 * 「用户手改目录」的可见延迟。30 秒是轮询与手工改盘之间的折中；要立刻看到就点
 * 「重新索引」（`/lake/reindex` 走的是实扫，不经过租约）。
 */
const READ_INDEX_LEASE_MS = 30_000;

function selectorOf(selector: Selector): ResolvedSelector {
  if (selector.kind === 'list') return { kind: 'list', symbols: selector.symbols };
  if (selector.kind === 'rank') return { kind: 'rank', rank: selector.rank ?? 1 };
  return { kind: 'all' };
}

/** 这条序列「谁要」：两端闭，开放终点写 `null`（与 `SeriesWant` 的口径一致）。 */
export function wantOf(intent: Intent): SeriesWant {
  return {
    intentId: intent.id,
    from: intent.target.from,
    to: intent.target.kind === 'range' ? intent.target.to : null,
    target: intent.target.kind,
  };
}

/**
 * Intent 当前要的标的。
 *
 * once（`range` / `latest`）用创建时的冻结快照；`follow` 的 `all` / `rank` 每轮重解
 * （目录不可用时退回快照，读接口不能因为交易所临时不可达就少画标的）。
 */
export async function symbolsOfIntent(
  deps: SeriesResolverDeps,
  intent: Intent,
): Promise<readonly string[]> {
  const fresh = intent.target.kind === 'follow' && intent.selector.kind !== 'list';
  if (!fresh) return unique(intent.selector.symbols);
  try {
    return unique(await deps.resolveSeries({
      venue: intent.venue,
      marketType: intent.marketType,
      selector: selectorOf(intent.selector),
    }));
  } catch {
    return unique(intent.selector.symbols);
  }
}

/** 一条 Intent 的粗进度：只读缓存水位，不展开 part / 覆盖段。 */
export interface IntentProgress {
  readonly seriesTotal: number;
  readonly seriesDone: number;
  /** 各序列「窗口内已覆盖比例」的算术平均（0..100；verified-empty/closed 也算覆盖）。 */
  readonly coveragePct: number;
}

/**
 * 单条 Intent 的进度：按覆盖段算（verified-empty / closed 都算已覆盖）。
 *
 * 不能按水位估：稀疏市场（预测市场）的空窗口是 verified-empty，没有数据却已
 * 核实；按 firstTs/lastTs 永远到不了 100%，follow 也永远进不了 live。单条
 * Intent 的序列数是个位数，每 2 秒轮询的代价可接受；全市场投影仍走
 * projectIntent，那条路径本来就要解析段。
 *
 * @param deps - 解析依赖（cache / market / now / 覆盖台账）。
 * @param intent - 目标 Intent。
 * @param market - 已注册的市场能力。
 * @param completion - latest 的冻结终点。
 * @param now - 当前时刻。
 * @returns 请求序列数、完整覆盖数、平均进度。
 */
export async function intentProgressOf(
  deps: SeriesResolverDeps,
  intent: Intent,
  market: Market,
  completion: Completion | undefined,
  now: number,
): Promise<IntentProgress> {
  const kinds = DATA_KINDS.filter((kind) => intent.kinds.includes(kind) && market.kinds.includes(kind));
  const tfs = intent.tfs.filter((tf) => market.timeframes.includes(tf));
  if (kinds.length === 0 || tfs.length === 0) {
    return { seriesTotal: 0, seriesDone: 0, coveragePct: 0 };
  }
  const symbols = unique(await symbolsOfIntent(deps, intent));
  const coverageDepsOf = coverageDepsReader(deps);
  let seriesTotal = 0;
  let seriesDone = 0;
  let ratioSum = 0;
  for (const symbol of symbols) {
    for (const kind of kinds) {
      for (const tf of tfs) {
        const key: SeriesKey = { venue: intent.venue, marketType: intent.marketType, symbol, kind, tf };
        let seriesId: string;
        let from: number;
        let to: number;
        try {
          seriesId = seriesIdOf(key);
          from = targetStart(intent, market, tf);
          to = targetEnd(intent, market, completion, now, tf);
        } catch {
          continue;
        }
        seriesTotal += 1;
        if (to < from) {
          // 没有可下的窗口：调度器同样跳过，按已完成算。
          seriesDone += 1;
          ratioSum += 1;
          continue;
        }
        /*
         * 进度必须按**段**算，不能只看水位：稀疏市场（预测市场）的空窗口是
         * verified-empty，没有数据却已经核实；按水位永远到不了 100%，follow 也
         * 永远进不了 live。段的口径与任务卡（projectIntent）同一份。
         */
        let segments: readonly CoverageSegment[];
        try {
          segments = await resolveCoverage(await coverageDepsOf(key), key, { from, to });
        } catch {
          continue;
        }
        if (segments.length === 0) continue;
        let covered = 0;
        let incomplete = false;
        for (const segment of segments) {
          if (segment.status === 'missing' || segment.status === 'unknown') incomplete = true;
          else covered += segment.to - segment.from + 1;
        }
        const ratio = Math.min(1, covered / (Math.max(1, to - from) + 1));
        ratioSum += ratio;
        if (!incomplete && ratio >= 1) seriesDone += 1;
      }
    }
  }
  return {
    seriesTotal,
    seriesDone,
    coveragePct: seriesTotal === 0 ? 0 : Math.round((ratioSum / seriesTotal) * 100),
  };
}

/**
 * 一条 Intent 的目标序列行。
 *
 * 行按 `(symbol, kind, tf)` 产；`kind` 用 `DATA_KINDS` 的顺序、`tf` 按时长排序，
 * 保证同一份事实每次得到同一顺序（分页与前端都依赖它稳定）。
 */
export async function seriesForIntent(
  deps: SeriesResolverDeps,
  intent: Intent,
  options: SeriesForIntentOptions = {},
): Promise<SeriesView[]> {
  const market = deps.market(intent.venue, intent.marketType);
  // 市场未注册 / 未启用：连能力都不知道，产不出可信的行；投影报 venue-unavailable。
  if (market === undefined) return [];
  const kinds = DATA_KINDS.filter(
    (kind) => intent.kinds.includes(kind) && market.kinds.includes(kind),
  );
  const tfs = intent.tfs
    .filter((tf) => market.timeframes.includes(tf))
    .sort(compareTimeframes);
  if (kinds.length === 0 || tfs.length === 0) return [];

  const completion = options.completion ?? completionOf(await deps.completions.read(), intent.id);
  const symbols = unique(options.symbols ?? await symbolsOfIntent(deps, intent));
  const now = deps.now();
  const coverageDepsOf = coverageDepsReader(deps);
  const specs: Array<{ key: SeriesKey; seriesId: string; from: number; to: number }> = [];

  for (const symbol of symbols) {
    for (const kind of kinds) {
      for (const tf of tfs) {
        const key: SeriesKey = { venue: intent.venue, marketType: intent.marketType, symbol, kind, tf };
        let seriesId: string;
        try {
          seriesId = seriesIdOf(key);
        } catch {
          // 不可移植的路径段：湖里建不出目录，投影按 unsupported 记。
          continue;
        }
        let to: number;
        try {
          to = targetEnd(intent, market, completion, now, tf);
        } catch {
          // 市场时钟算不出该 tf（session 太短）：调度器也会裁掉它。
          continue;
        }
        specs.push({ key, seriesId, from: targetStart(intent, market, tf), to });
      }
    }
  }

  return mapLimit(specs, 24, async ({ key, seriesId, from, to }): Promise<SeriesView> => {
    /*
     * 一次补索引同时拿到段与摘要：先 `coverageOf` 再 `resolveCoverage` 会把同一
     * 个目录列两遍、tail 读两遍。`to < from` 是没有可下的窗口，这时不补索引
     * （`resolveCoverage` 同样会早退），摘要退回只读目录的 `coverageOf`。
     */
    const coverage = to < from
      ? { segments: [] as readonly CoverageSegment[], summary: await coverageOf(deps.root, key) }
      : await resolveCoverageWithSummary(await coverageDepsOf(key), key, { from, to });
    // wantedBy 的窗口也要按 tf 对齐：客户端任务卡的进度分母直接取自这里，
    // 用原始本地午夜会让 1d 卡片永远 99%。
    const want = { ...wantOf(intent), from, to: intent.target.kind === 'range' ? to : null };
    return viewOf(key, seriesId, coverage.summary, coverage.segments, [want]);
  });
}

/**
 * 一页「湖里存在的序列」，与 Intent 无关。
 *
 * 候选来自两处：目录遍历（权威，含还没索引的序列）与缓存水位（目录暂时读不出时
 * 仍然能列出已知序列）。分页单位是 **symbol**（不是行）：一个标的的 kind×tf 不分页，
 * 前端画一张卡时不会只拿到一半的周期。
 */
export async function listSeriesPage(
  deps: SeriesResolverDeps,
  query: SeriesQuery,
  intents: readonly Intent[],
  options: SeriesPageOptions = {},
): Promise<SeriesPage> {
  const keys = await candidateKeys(deps, query, options.cached ?? []);
  const bySymbol = new Map<string, SeriesKey[]>();
  for (const key of keys.values()) {
    const list = bySymbol.get(key.symbol) ?? [];
    list.push(key);
    bySymbol.set(key.symbol, list);
  }
  const symbols = [...bySymbol.keys()].sort(compareText);
  const limit = clampLimit(options.limit);
  const remaining = options.cursor === undefined
    ? symbols
    : symbols.filter((symbol) => compareText(symbol, options.cursor!) > 0);
  const pageSymbols = remaining.slice(0, limit);
  const nextCursor = remaining.length > pageSymbols.length ? pageSymbols.at(-1) ?? null : null;

  const coverageDepsOf = coverageDepsReader(deps);
  const wantCache = new Map<string, Promise<readonly string[]>>();
  const rows: SeriesView[] = [];
  for (const symbol of pageSymbols) {
    const symbolKeys = (bySymbol.get(symbol) ?? []).sort(compareKeys);
    for (const key of symbolKeys) {
      const coverage = await coverageOf(deps.root, key);
      const from = query.from ?? coverage?.firstTs;
      const to = query.to ?? coverage?.lastTs;
      const segments = from !== undefined && to !== undefined && from <= to
        ? await resolveCoverage(await coverageDepsOf(key), key, { from, to })
        : [];
      const wants = await wantsOf(deps, intents, key, wantCache);
      rows.push(viewOf(key, seriesIdOf(key), coverage, segments, wants));
    }
  }
  return { symbols: pageSymbols, rows, nextCursor, total: symbols.length };
}

/** 单序列覆盖：窗口缺省取已落盘的首末（没有数据时给 `segments: []`）。 */
export async function seriesCoverage(
  deps: SeriesResolverDeps,
  key: SeriesKey,
  intents: readonly Intent[],
  window: { readonly from?: number; readonly to?: number } = {},
): Promise<SeriesView> {
  const coverageDepsOf = coverageDepsReader(deps);
  const coverage = await coverageOf(deps.root, key);
  const from = window.from ?? coverage?.firstTs;
  const to = window.to ?? coverage?.lastTs;
  const segments = from !== undefined && to !== undefined && from <= to
    ? await resolveCoverage(await coverageDepsOf(key), key, { from, to })
    : [];
  const wants = await wantsOf(deps, intents, key, new Map());
  return viewOf(key, seriesIdOf(key), coverage, segments, wants);
}

/** 覆盖判定要用的台账与日历。 */
interface CoverageExtras {
  readonly calendar: MarketCalendar;
  readonly checks?: readonly CheckRow[];
}

/**
 * 读一个市场的有效日历与缺口台账。
 *
 * 读失败只 warn 并退回「注册日历 / 没有台账」：台账读不出来时把区间判成 verified-empty
 * 会让下载端跳过实际的缺口，宁可多下一次；日历退化成注册值只影响休市判定的精度。
 */
async function coverageExtrasOf(deps: SeriesResolverDeps, market: Market): Promise<CoverageExtras> {
  let calendar: MarketCalendar = market.calendar;
  try {
    calendar = await readCalendar(deps.root, market, market.calendar);
  } catch (error) {
    deps.warn(`[lake] ${market.venue} · ${market.marketType} 日历读不出来，沿用注册日历：${String(error)}`);
  }
  try {
    return { calendar, checks: await readChecks(deps.root, market) };
  } catch (error) {
    deps.warn(`[lake] ${market.venue} · ${market.marketType} 缺口台账读不出来，按没有核对过处理：${String(error)}`);
    return { calendar };
  }
}

/**
 * 按市场懒读台账/日历，同一份读接口里跨多个市场时只读一次盘。
 *
 * 一个读接口会扫几十个序列、只落在几个市场上；每个序列各读一遍 CSV 是纯粹的浪费。
 */
function coverageDepsReader(deps: SeriesResolverDeps): (key: SeriesKey) => Promise<CoverageDeps> {
  const base: CoverageDeps = {
    root: deps.root,
    cache: deps.cache,
    warn: deps.warn,
    indexLeaseMs: READ_INDEX_LEASE_MS,
  };
  const extras = new Map<string, Promise<CoverageExtras>>();
  return async (key) => {
    const market = deps.market(key.venue, key.marketType);
    if (market === undefined) return base;
    const id = marketKeyOf(key.venue, key.marketType);
    let pending = extras.get(id);
    if (pending === undefined) {
      pending = coverageExtrasOf(deps, market);
      extras.set(id, pending);
    }
    return { ...base, ...(await pending) };
  };
}

/** 谁要这条序列（follow 的 live selector 按 Intent 懒解析一次）。 */
async function wantsOf(
  deps: SeriesResolverDeps,
  intents: readonly Intent[],
  key: SeriesKey,
  cache: Map<string, Promise<readonly string[]>>,
): Promise<SeriesWant[]> {
  const wants: SeriesWant[] = [];
  for (const intent of intents) {
    if (intent.venue !== key.venue || intent.marketType !== key.marketType) continue;
    if (!intent.kinds.includes(key.kind) || !intent.tfs.includes(key.tf)) continue;
    let symbols = cache.get(intent.id);
    if (symbols === undefined) {
      symbols = symbolsOfIntent(deps, intent);
      cache.set(intent.id, symbols);
    }
    if (!(await symbols).includes(key.symbol)) continue;
    wants.push(wantOf(intent));
  }
  return wants;
}

/** 目录 ∪ 缓存水位 → 去重后的候选键（已按查询过滤）。 */
async function candidateKeys(
  deps: SeriesResolverDeps,
  query: SeriesQuery,
  cached: readonly SeriesSummary[],
): Promise<Map<string, SeriesKey>> {
  const keys = new Map<string, SeriesKey>();
  const keep = (key: SeriesKey): void => {
    if (query.venue !== undefined && key.venue !== query.venue) return;
    if (query.marketType !== undefined && key.marketType !== query.marketType) return;
    if (query.symbol !== undefined && key.symbol !== query.symbol) return;
    if (query.kind !== undefined && key.kind !== query.kind) return;
    if (query.tf !== undefined && key.tf !== query.tf) return;
    try {
      keys.set(seriesIdOf(key), key);
    } catch {
      // 目录名里有非法路径段（手误或别的平台留下的目录）：跳过它，别让整个读接口 500。
    }
  };
  for await (const key of listSeriesDirs(deps.root)) keep(key);
  for (const state of cached) {
    // 摘要自带五段身份；还没回填的旧行由 seriesKeyOf 回退解析一次。
    const key = seriesKeyOf(state);
    if (key !== undefined) keep(key);
  }
  return keys;
}

function viewOf(
  key: SeriesKey,
  seriesId: string,
  coverage: Awaited<ReturnType<typeof coverageOf>>,
  segments: readonly CoverageSegment[],
  wantedBy: readonly SeriesWant[],
): SeriesView {
  return {
    seriesId,
    venue: key.venue,
    marketType: key.marketType,
    symbol: key.symbol,
    kind: key.kind,
    tf: key.tf,
    ...(coverage === undefined
      ? {}
      : { firstTs: coverage.firstTs, lastTs: coverage.lastTs }),
    parts: coverage?.parts ?? 0,
    tailRows: coverage?.tailRows ?? 0,
    bytes: coverage?.bytes ?? 0,
    segments,
    wantedBy,
  };
}

/** 分页上限 200 个标的；0/负数/NaN 与未给同义（用满一页）。 */
function clampLimit(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw) || raw <= 0) return 200;
  return Math.min(200, Math.floor(raw));
}

function compareKeys(left: SeriesKey, right: SeriesKey): number {
  return DATA_KINDS.indexOf(left.kind) - DATA_KINDS.indexOf(right.kind)
    || compareTimeframes(left.tf, right.tf);
}

/** 标的是任意字符串：用码元顺序而不是本地化比较，跨机器才稳定。 */
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
