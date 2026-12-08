// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest/lake/*` 控制面。
 *
 * 只做参数校验/归一/转发：三个业务入口（static / latest / follow）把 body 折成一条
 * **不可变** Intent；暂停 / 重试 / 延长 / 删除各自写独立事实，Intent 本身永不原地改。
 * `all` / `rank` 的标的解析与序列行都是注入的（`resolveSeries` / `seriesForIntent` /
 * `intentSymbols`），路由不猜标的、不自己扫 parquet；分页在路由这一层按 symbol 切，
 * 只把当前页交给解析器。
 *
 * 所有写接口先过只读门（`409 lake-read-only`），响应带统一信封
 * `{readOnly, writerPid, revision, generatedAt}`；错误仍走扁平 `{code, message}`，
 * 与既有 `/dsh-invest/*` 一致。
 *
 * 两块按市场分文件的 CSV 也在这里：`/lake/missing-checks`（缺口台账）与
 * `/lake/calendar`（交易日历）。它们的读接口**必须**带 `venue` 与 `marketType` ——
 * 文件按 `<venue>/<marketType>` 一份，没有「全湖枚举」的廉价实现，猜一个市场返回空表
 * 比 400 更容易让人以为「真的没有核对记录」。
 *
 * @module dsh-invest/host/lake/routes
 */

import { stat } from 'node:fs/promises';
import { sendError, sendJson, readBody, type HttpRequestLike, type HttpResponseLike } from './http.ts';
import { attemptStats, blockedWindows, isTransientFailureCode, pruneAttempts, type AttemptEvent } from './attempts.ts';
import { completionOf, type Completion, type CompletionsFile } from './completions.ts';
import {
  MAX_EPOCH_MS,
  readChecks,
  seriesPathOf,
  upsertCheck,
  type CheckRow,
  type MarketRef,
} from './checks.ts';
import {
  readCalendar,
  readCalendarRows,
  validateCalendarFile,
  validateCalendarRow,
  writeCalendar,
  type CalendarRow,
} from './calendar.ts';
import { type Intent, type IntentsFile, type Selector, type Target } from './intents.ts';
import type { Market } from './market.ts';
import { marketTypeMatches } from './market-type.ts';
import { projectIntent, type AttemptSummary, type BlockedReason, type IntentState, type IntentView, type SeriesView } from './projections.ts';
import { isPortableSegment, listParts, marketKeyOf, seriesDir, seriesIdOf, seriesKeyOfParts, listSeriesDirs, tailPath } from './paths.ts';
import { lakeSymbolOf, wireSymbolOf } from './symbol-wire.ts';
import { seriesKeyOf } from './paths.ts';
import { resolveCoverageWithSummary } from './coverage.ts';
import { clipSegments, subtractSegments } from './segments.ts';
import {
  intentProgressOf,
  listSeriesPage,
  seriesCoverage,
  type SeriesForIntentOptions,
  type SeriesResolverDeps,
} from './series.ts';
import { sweepCompaction } from './sweep.ts';
import { readSettlements, removeSettlement } from './settlements.ts';
import { listInstallations } from './installations.ts';
import { indexSeries } from './indexer.ts';
import { isTradableStatus } from './instrument.ts';
import { dedupeIntent } from './dedupe.ts';
import { storageSnapshot } from './storage.ts';
import { targetEnd } from './work.ts';
import { isSuppressed, type SuppressionScope, type SuppressionsFile } from './suppressions.ts';
import { DATA_KINDS, lakeTimeframeOf, type DataKind, type LakeCache, type SeriesKey, type SeriesSummary, type Timeframe } from './types.ts';
import { lakeStats } from '../feed/lake-stats.ts';
import { impossibleForMarket, type MarketHealth } from './health.ts';
import type { VenueRegistry } from './venues/registry.ts';

const BODY_LIMIT = 256 * 1024;
/** 序列分页上限：一页最多 200 个标的（kind×tf 行随标的一起给）。 */
const SERIES_PAGE_MAX = 200;
/** 每次 `POST /lake/reindex` 同步补索引的序列数；无参时不排队列，跑完一批就回。 */
const REINDEX_BATCH = 100;

/** Intent 存储（建/删是命令，暂停/完成/尝试各是独立事实）。 */
export interface IntentStore {
  read(): Promise<IntentsFile>;
  create(
    input: Omit<Intent, 'id' | 'createdAt'>,
    now: number,
  ): Promise<{ intent: Intent; revision: number }>;
  remove(intentId: string): Promise<{ removed: boolean; revision: number }>;
}

/** 暂停事实存储。 */
export interface SuppressionStore {
  read(): Promise<SuppressionsFile>;
  set(scope: SuppressionScope, paused: boolean, now: number): Promise<SuppressionsFile>;
  removeIntent(intentId: string): Promise<SuppressionsFile>;
}

/** 完成事实存储。 */
export interface CompletionStore {
  read(): Promise<CompletionsFile>;
  remove(intentId: string): Promise<CompletionsFile>;
}

/** 尝试日志：追加式，只读与 retry 两种入口。 */
export interface AttemptStore {
  read(): Promise<readonly AttemptEvent[]>;
  retry(intentId: string, at: number): Promise<void>;
}

/** 路由依赖。 */
export interface LakeRouteDeps {
  readonly root: string;
  readonly cache: LakeCache;
  readonly registry: VenueRegistry;
  /**
   * 市场运行时健康。旧 syncer 下线后由事实（Intent/暂停/尝试日志）重算，见 `health.ts`；
   * 这里只承诺**形状**，不承诺它是内存里的同步器快照。
   */
  health(venue: string, marketType: string): Promise<MarketHealth>;
  /** 写入口的只读判定：另一个实例持有写锁时必须回 409，而不是假装写下。 */
  readOnly(): boolean;
  /** 写锁持有者的 pid；只读实例没有（信封里写 null）。 */
  writerPid(): number | undefined;
  now(): number;
  /** 补索引 / 压实的告警出口（与运行时同一个 `warn`）。 */
  warn(message: string): void;
  /** `venue:marketType` → 市场；未注册返回 `undefined`（投影据此说 venue-unavailable）。 */
  market(venue: string, marketType: string): Market | undefined;
  /** `venue:marketType` → 本地模拟执行器 id；执行器 id 的市场段可能不按市场键拼。 */
  paperExecutorOf?(venue: string, marketType: string): string | undefined;
  /**
   * 服务端解析 `selector.all` / `rank`（`list` 由路由直接取清单）。
   *
   * 解析不了（市场没注册、目录取不到）就抛：路由把它折成 400，而不是替用户编一个空集。
   */
  resolveSeries(request: {
    readonly venue: string;
    readonly marketType: string;
    readonly selector: SelectorInput;
  }): Promise<readonly string[]>;
  /**
   * 一条 Intent 的目标序列行（覆盖/进度的事实来源）。
   *
   * `options.symbols` 是分页后的标的子集：读接口按 symbol 分页时只解析这一页，
   * 不会为一个 533 标的的 Intent 先把 1066 条序列全扫一遍。
   */
  seriesForIntent(
    intent: Intent,
    options?: SeriesForIntentOptions,
  ): Promise<readonly SeriesView[]>;
  /** 该 Intent 当前要的标的（once 冻结快照；follow 的 all/rank 实时解析）。 */
  intentSymbols(intent: Intent): Promise<readonly string[]>;
  readonly intents: IntentStore;
  readonly suppressions: SuppressionStore;
  readonly completions: CompletionStore;
  readonly attempts: AttemptStore;
  readonly scheduler: { tick(): Promise<void> };
  rebuildCache(): Promise<void>;
  listSeries(query: { venue?: string; symbol?: string }): Promise<SeriesSummary[]>;
}

/** 建 Intent 时 body 里 `selector` 的三种形态（解析后落盘成 `Selector`）。 */
export type SelectorInput =
  | { readonly kind: 'list'; readonly symbols: readonly string[] }
  | { readonly kind: 'all' }
  | {
    readonly kind: 'rank';
    readonly rank: number;
    /** 排序口径；缺省 volume（UI 的「按成交量前 N」）。 */
    readonly order?: 'volume' | 'symbol';
  };

function queryOf(url: string | undefined): URLSearchParams {
  const index = (url ?? '').indexOf('?');
  return new URLSearchParams(index < 0 ? '' : (url ?? '').slice(index + 1));
}

function jsonOf(raw: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(raw) as unknown;
    return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * `/lake/markets` 的一行：市场能力 + 名录标的数 + 运行时健康/速率。
 *
 * `symbols` 优先取 `_cache/lake.sqlite` 的 `instrument` 表条数；表里没有这个市场时改问上游
 * 一次（只读兜底）——新湖/刷新失败时它仍然如实回答，而不是把市场藏起来。
 * `rate` 只有 `weightPerMinute` 是驱动契约字段，另外两个没有真源时如实写 `null`。
 */
export interface MarketView {
  readonly venue: string;
  readonly marketType: string;
  readonly label: string;
  readonly symbols: number;
  /** false 表示索引还没建（symbols 只是 0，不是真的没有标的）。 */
  readonly symbolsIndexed: boolean;
  readonly kinds: readonly DataKind[];
  readonly timeframes: readonly Timeframe[];
  readonly calendar: Market['calendar'];
  readonly enabled: boolean;
  readonly health: {
    readonly state: MarketHealth['state'];
    readonly backoffUntil: number | null;
    readonly lastError: string | null;
    readonly lastClosedBar: number | null;
    readonly lagMs: number | null;
    readonly pendingJobs: number;
    readonly rate: {
      readonly barsPerMinute: number | null;
      readonly requestsPerMinute: number | null;
      readonly weightPerMinute: number;
    };
  };
}

/** 控制面统一信封：读接口与写接口都说清「谁在写、版本多少、什么时候生成」。 */
interface Envelope {
  readonly readOnly: boolean;
  readonly writerPid: number | null;
  readonly revision: number;
  readonly generatedAt: number;
}

function envelopeOf(deps: LakeRouteDeps, revision: number): Envelope {
  return {
    readOnly: deps.readOnly(),
    writerPid: deps.writerPid() ?? null,
    revision,
    generatedAt: deps.now(),
  };
}

/** 只读实例：任何写入口都回 409，且错误码固定（前端只认这一个码）。 */
function readOnlyGuard(deps: LakeRouteDeps, res: HttpResponseLike): boolean {
  if (!deps.readOnly()) return false;
  sendError(res, 409, 'lake-read-only', '行情湖以只读模式打开（另一个实例正在写），不能写入控制面。');
  return true;
}

/**
 * CSV 台账 / 日历没有 revision：文件本身就是权威、也能被手改，编一个版本号只会让
 * 「谁改了哪一版」变成猜的。信封里恒 0，写成功与否由 HTTP 状态回答。
 */
const CSV_REVISION = 0;

function csvEnvelopeOf(deps: LakeRouteDeps): Envelope {
  return {
    readOnly: deps.readOnly(),
    writerPid: deps.writerPid() ?? null,
    revision: CSV_REVISION,
    generatedAt: deps.now(),
  };
}

/** `?venue=&marketType=`；缺一个或不是一个合法路径段都返回 `undefined`。 */
function marketRefOf(query: URLSearchParams): MarketRef | undefined {
  const venue = query.get('venue');
  const marketType = query.get('marketType');
  if (venue === null || marketType === null) return undefined;
  if (!isPortableSegment(venue) || !isPortableSegment(marketType)) return undefined;
  return { venue, marketType };
}

/**
 * 可选文本字段：缺省/空串都算没给；给了但不是字符串、或含换行都算不合规（`null`）。
 *
 * 换行要在这里挡：CSV 是一行一条记录，带换行的字段写下去会变成两条，读回来少一条，
 * 而写接口却回了 200。
 */
function optionalText(record: Record<string, unknown>, field: string): string | undefined | null {
  const value = record[field];
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return null;
  return value;
}

/** 校验 POST 的一行缺口核对。 */
function checkRowOf(body: Record<string, unknown>): CheckRow | undefined {
  const venue = body['venue'];
  const marketType = body['marketType'];
  const symbol = body['symbol'];
  if (typeof venue !== 'string' || typeof marketType !== 'string' || typeof symbol !== 'string') return undefined;
  if (symbol === '' || !isPortableSegment(venue) || !isPortableSegment(marketType)) return undefined;
  const kind = body['kind'];
  const timeframeRaw = body['timeframe'];
  if (typeof kind !== 'string' || !(DATA_KINDS as readonly string[]).includes(kind)) return undefined;
  if (typeof timeframeRaw !== 'string') return undefined;
  const timeframe = lakeTimeframeOf(timeframeRaw);
  if (timeframe === undefined) return undefined;
  const from = integerOf(body['from']);
  const to = integerOf(body['to']);
  if (from === undefined || to === undefined || from > to) return undefined;
  // `new Date(ts).toISOString()` 在 |ts| > 8.64e15 时抛；先挡住，让它变成 400 而不是 500。
  if (Math.abs(from) > MAX_EPOCH_MS || Math.abs(to) > MAX_EPOCH_MS) return undefined;
  if (typeof body['verified'] !== 'boolean') return undefined;
  const reasonType = optionalText(body, 'reasonType');
  const reason = optionalText(body, 'reason');
  const evidenceUrl = optionalText(body, 'evidenceUrl');
  const seriesPath = optionalText(body, 'seriesPath');
  if (reasonType === null || reason === null || evidenceUrl === null || seriesPath === null) return undefined;
  return {
    venue,
    marketType,
    symbol,
    kind: kind as DataKind,
    timeframe,
    from,
    to,
    verified: body['verified'],
    ...(reasonType === undefined ? {} : { reasonType }),
    ...(reason === undefined ? {} : { reason }),
    ...(evidenceUrl === undefined ? {} : { evidenceUrl }),
    ...(seriesPath === undefined ? {} : { seriesPath }),
  };
}

/** 校验 PUT 的一行日历。 */
function calendarRowOf(value: unknown): CalendarRow | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const venue = record['venue'];
  const marketType = record['marketType'];
  const date = record['date'];
  const isOpen = record['isOpen'];
  if (typeof venue !== 'string' || typeof marketType !== 'string' || typeof date !== 'string') return undefined;
  if (typeof isOpen !== 'boolean' || !isPortableSegment(venue) || !isPortableSegment(marketType)) return undefined;
  const openTime = optionalText(record, 'openTime');
  const closeTime = optionalText(record, 'closeTime');
  const timezone = optionalText(record, 'timezone');
  const note = optionalText(record, 'note');
  if (openTime === null || closeTime === null || timezone === null || note === null) return undefined;
  const row: CalendarRow = {
    venue,
    marketType,
    date,
    isOpen,
    ...(openTime === undefined ? {} : { openTime }),
    ...(closeTime === undefined ? {} : { closeTime }),
    ...(timezone === undefined ? {} : { timezone }),
    ...(note === undefined ? {} : { note }),
  };
  return validateCalendarRow(row) === undefined ? row : undefined;
}


async function bodyOf(req: HttpRequestLike, res: HttpResponseLike): Promise<Record<string, unknown> | undefined> {
  const raw = await readBody(req, BODY_LIMIT);
  if (raw === undefined) {
    sendError(res, 413, 'payload-too-large', '请求体超过 256 KB。');
    return undefined;
  }
  const body = jsonOf(raw);
  if (body === undefined) {
    sendError(res, 400, 'bad-json', '请求体不是 JSON 对象。');
    return undefined;
  }
  return body;
}

function integerOf(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && Number.isInteger(raw) ? raw : undefined;
}

/** 两个取值集合是否相同（`kinds` / `tfs` 的顺序不是语义）。 */
function sameSet<T>(left: readonly T[], right: readonly T[]): boolean {
  if (left.length !== right.length) return false;
  const values = new Set<T>(left);
  return right.every((value) => values.has(value));
}

function kindsOf(raw: unknown): readonly DataKind[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  if (!raw.every((value) => typeof value === 'string' && (DATA_KINDS as readonly string[]).includes(value))) {
    return undefined;
  }
  return [...new Set(raw as DataKind[])];
}

function tfsOf(raw: unknown): readonly Timeframe[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: Timeframe[] = [];
  for (const value of raw) {
    const timeframe = lakeTimeframeOf(value);
    if (timeframe === undefined) return undefined;
    if (!out.includes(timeframe)) out.push(timeframe);
  }
  return out;
}

/**
 * `selector` 的三种合法形状。
 *
 * 多余的键一律拒绝：`{kind:'rank', rank, order}`（旧订阅的 `order: 'quoteVolume'`）曾被
 * 静默丢弃 —— 调用方以为按成交量排了序，实际拿到的是目录顺序。宁可 400 也不猜。
 */
const SELECTOR_INPUT_KEYS: Readonly<Record<SelectorInput['kind'], ReadonlySet<string>>> = {
  list: new Set(['kind', 'symbols']),
  all: new Set(['kind']),
  rank: new Set(['kind', 'rank', 'order']),
};

function selectorInputOf(raw: unknown): SelectorInput | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const kind = record['kind'];
  if (kind === 'list') {
    if (extraSelectorKey(record, kind) !== undefined) return undefined;
    const symbols = record['symbols'];
    if (!Array.isArray(symbols) || symbols.length === 0) return undefined;
    if (symbols.some((symbol) => typeof symbol !== 'string' || symbol === '')) return undefined;
    return { kind: 'list', symbols: [...new Set(symbols as string[])] };
  }
  if (kind === 'all') {
    if (extraSelectorKey(record, kind) !== undefined) return undefined;
    return { kind: 'all' };
  }
  if (kind === 'rank') {
    if (extraSelectorKey(record, kind) !== undefined) return undefined;
    const rank = integerOf(record['rank']);
    if (rank === undefined || rank <= 0) return undefined;
    /*
     * `order` 曾经被静默丢弃，后来矫枉过正成一律 400 —— 两种都让「按成交量前 N」
     * 不可用。现在显式收下：volume（默认）/ symbol；旧客户端的 quoteVolume 归一成
     * volume，别的值才 400。
     */
    const rawOrder = record['order'];
    if (rawOrder !== undefined && rawOrder !== 'volume' && rawOrder !== 'symbol' && rawOrder !== 'quoteVolume') {
      return undefined;
    }
    const order = rawOrder === 'symbol' ? 'symbol' : 'volume';
    return { kind: 'rank', rank, order };
  }
  return undefined;
}

function extraSelectorKey(record: Record<string, unknown>, kind: SelectorInput['kind']): string | undefined {
  const allowed = SELECTOR_INPUT_KEYS[kind];
  return Object.keys(record).find((key) => !allowed.has(key));
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** 该 Intent 最近一次 retry 的时刻；与 `work.ts` / `scheduler.ts` 同口径。 */
function latestRetryOf(attempts: readonly AttemptEvent[], intentId: string): number {
  let latest = 0;
  for (const event of attempts) {
    if (event.type === 'retry' && event.intentId === intentId && event.at > latest) latest = event.at;
  }
  return latest;
}

/**
 * 一条 Intent 最近一次**尝试**的摘要。
 *
 * retry 事件不是尝试：它没有 outcome，回答不了「上次为什么没成」。同一 `at` 有多条时取
 * 日志里靠后的那条 —— append-only 的顺序就是发生顺序。
 */
function lastAttemptOf(attempts: readonly AttemptEvent[], intentId: string): AttemptSummary | undefined {
  let latest: AttemptSummary | undefined;
  for (const event of attempts) {
    if (event.type !== 'attempt' || event.intentId !== intentId) continue;
    // 出站守卫的「正在退避」不是一次失败的尝试：它不该成为卡片详情里的 lastError。
    if (event.outcome === 'error' && isTransientFailureCode(event.code)) continue;
    if (latest !== undefined && event.at < latest.at) continue;
    latest = {
      at: event.at,
      outcome: event.outcome,
      ...(event.code === undefined ? {} : { code: event.code }),
      ...(event.message === undefined ? {} : { message: event.message }),
    };
  }
  return latest;
}

/**
 * 这条序列在**这个 Intent 自己的**目标窗口上是否已经被挡死。
 *
 * 判定顺序（与投影的「空窗口不算不可用」同一条纪律）：
 * 1. 先算该 tf 的目标终点；`range` 用冻结的 `to`，`latest` 用 `resolvedTo`，其余按
 *    `lastClosedBar`（与 `work.ts` 的 `targetEnd` 同一函数）。
 * 2. 空 / 反向窗口（`to < from`）**永不**标 blockedBy：没有可下的窗口，把一段 fatal
 *    算到它头上会得出「failed 却 100%」（见 `projections.ts` 的 targetSpecs）。
 * 3. 只认**本 Intent 自己**的尝试事实（`intentId` 相等）。A Intent 的 fatal 只说明
 *    「A 这条命令别重试这一段」，不能把同一条序列上 B Intent 的窗口也报成 failed；
 *    retry horizon 同样取本 Intent 的 retry 事件。
 * 4. 把 attempts 的 blockedWindows 裁到该窗口后做区间减法：**只有整段窗口都被盖住**
 *    才算挡死。原来的「相交即挡死」会把只坏了一小段、其余还能下的序列报成 failed。
 * 5. 窗口两端都来自这条 Intent，不跨 Intent 共享：同一条序列对别的 Intent 可用是常态。
 *
 * ⚠️ 残留：调度器（`work.ts` 的 `planWork`）仍用「该序列的全部 attempts」做区间减法，
 * 同一序列上另一个 Intent 的 fatal 会挡掉这个 Intent 的 work。那是 Task 10 的口径，
 * 本任务只修读侧的判定；排 work 时同样要按 `intentId` 过滤才彻底一致。
 *
 * `own` / `retries` 由调用方按 `(intentId, seriesId)` 分桶后传入：这里原本每行都扫
 * 一遍整份尝试日志（一个 1376 标的、5.7 万条尝试的 Intent 是 O(行 × 事件)），
 * 投影会因此把宿主钉住几分钟。
 */
function blockedFor(
  intent: Intent,
  row: SeriesView,
  own: readonly AttemptEvent[],
  retries: readonly AttemptEvent[],
  market: Market | undefined,
  completion: Completion | undefined,
  now: number,
): boolean {
  if (row.venue !== intent.venue || row.marketType !== intent.marketType) return false;
  if (!intent.kinds.includes(row.kind) || !intent.tfs.includes(row.tf)) return false;
  const from = intent.target.from;
  let to: number;
  if (intent.target.kind === 'range') {
    to = intent.target.to;
  } else {
    if (market === undefined) return false;
    try {
      to = targetEnd(intent, market, completion, now, row.tf);
    } catch {
      // 市场时钟算不出该 tf：投影按 unsupported 记，不该说「被挡死」。
      return false;
    }
  }
  if (to < from) return false;
  const sinceRetry = latestRetryOf(retries, intent.id);
  const blocked = clipSegments(blockedWindows(own, row.seriesId, sinceRetry), { from, to });
  /*
   * 只看「真正缺的段」是否全被 blockedWindows 盖住。不能拿整个 Intent 窗口做减法：
   * 窗口前面往往有周末/节假日（closed）或已覆盖段，它们不会出现在 blocked 里，
   * 于是「缺口全被挡死」会被误判成「窗口没被盖满」，卡片永远 running。
   */
  const gaps = clipSegments(
    row.segments
      .filter((segment) => segment.status === 'missing' || segment.status === 'unknown')
      .map((segment) => [segment.from, segment.to] as const),
    { from, to },
  );
  if (gaps.length === 0) return false;
  return subtractSegments(gaps, blocked).length === 0;
}

/**
 * 给一组行填 `blockedBy`：只标那些「在本 Intent 窗口上整段被挡死」的 Intent。
 *
 * 与 `blockedFor` 一起构成读侧唯一的 blockedBy 口径；`series.ts` 只产 segments/wantedBy。
 */
function withBlockedBy(args: {
  readonly rows: readonly SeriesView[];
  readonly intents: readonly Intent[];
  readonly attemptsBySeries: ReadonlyMap<string, ReadonlyMap<string, readonly AttemptEvent[]>>;
  readonly retriesByIntent: ReadonlyMap<string, readonly AttemptEvent[]>;
  readonly completions: CompletionsFile;
  readonly market: (venue: string, marketType: string) => Market | undefined;
  readonly now: number;
}): readonly SeriesView[] {
  const byId = new Map(args.intents.map((intent) => [intent.id, intent]));
  return args.rows.map((row) => {
    const ids: string[] = [];
    for (const want of row.wantedBy) {
      const intent = byId.get(want.intentId);
      if (intent === undefined) continue;
      const market = args.market(intent.venue, intent.marketType);
      const own = args.attemptsBySeries.get(intent.id)?.get(row.seriesId) ?? [];
      const retries = args.retriesByIntent.get(intent.id) ?? [];
      if (!blockedFor(intent, row, own, retries, market, completionOf(args.completions, intent.id), args.now)) {
        continue;
      }
      ids.push(intent.id);
    }
    if (ids.length === 0) return row;
    return { ...row, blockedBy: [...new Set(ids)] };
  });
}

/** 序列行出 HTTP 前把湖内编码的 symbol 解回原始写法。 */
function wireSeriesRow(row: SeriesView): SeriesView {
  return { ...row, symbol: wireSymbolOf(row.symbol) };
}

function wireSeries(rows: readonly SeriesView[]): readonly SeriesView[] {
  return rows.map(wireSeriesRow);
}

/**
 * 把尝试日志按 Intent（以及 Intent × 序列）分一次桶。
 *
 * 读侧原本对每条 Intent、每一行各扫一遍整份日志：214 条 Intent × 8 万条事件是
 * 秒级到分钟级的纯浪费，一个 1376 标的的 Intent 更会把宿主钉在投影上。分一次桶，
 * 之后 `lastAttemptOf` / 「最后一分钟几条」/ `blockedWindows` 都只扫自己的那一小份。
 *
 * `bySeries` 与 `scheduler` 的 `groupAttemptsBySeries` 同一动机，只是读侧多要
 * intent 一层：blockedBy 只认「本 Intent 在本序列上试过什么」。
 */
interface AttemptBuckets {
  readonly byIntent: ReadonlyMap<string, readonly AttemptEvent[]>;
  readonly bySeries: ReadonlyMap<string, ReadonlyMap<string, readonly AttemptEvent[]>>;
  readonly retries: ReadonlyMap<string, readonly AttemptEvent[]>;
}

function bucketAttempts(attempts: readonly AttemptEvent[]): AttemptBuckets {
  const byIntent = new Map<string, AttemptEvent[]>();
  const bySeries = new Map<string, Map<string, AttemptEvent[]>>();
  const retries = new Map<string, AttemptEvent[]>();
  for (const event of attempts) {
    if (event.type === 'retry') {
      const bucket = retries.get(event.intentId);
      if (bucket === undefined) retries.set(event.intentId, [event]);
      else bucket.push(event);
      continue;
    }
    const own = byIntent.get(event.intentId);
    if (own === undefined) byIntent.set(event.intentId, [event]);
    else own.push(event);
    let series = bySeries.get(event.intentId);
    if (series === undefined) {
      series = new Map();
      bySeries.set(event.intentId, series);
    }
    const bucket = series.get(event.seriesId);
    if (bucket === undefined) series.set(event.seriesId, [event]);
    else bucket.push(event);
  }
  return { byIntent, bySeries, retries };
}

/** 读接口把湖的依赖折成序列解析器要的那份形状（与 `index.ts` 的接线同源）。 */
function resolverDepsOf(deps: LakeRouteDeps): SeriesResolverDeps {
  return {
    root: deps.root,
    cache: deps.cache,
    warn: deps.warn,
    market: (venue, marketType) => deps.market(venue, marketType),
    resolveSeries: (request) => deps.resolveSeries(request),
    completions: deps.completions,
    now: deps.now,
  };
}

/** 分页大小：缺省/非法都取满一页，上限 200。 */
function seriesLimitOf(raw: string | null): number {
  if (raw === null) return SERIES_PAGE_MAX;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return SERIES_PAGE_MAX;
  return Math.min(SERIES_PAGE_MAX, Math.floor(value));
}

/** 标的列表的分页上限（选择器弹窗一次最多 500 个）。 */
const SYMBOLS_PAGE_MAX = 500;

function symbolsLimitOf(raw: string | null): number {
  if (raw === null) return 200;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return 200;
  return Math.min(SYMBOLS_PAGE_MAX, Math.floor(value));
}

/** `order=volume` 的 cursor：非负整数 offset；非法返回 `undefined`（回 400）。 */
function offsetOfCursor(raw: string): number | undefined {
  if (raw === '') return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** 按 symbol 分页：`cursor` 是上一页最后一个标的，keyset 只走比它大的。 */
function pageSymbols(
  symbols: readonly string[],
  cursor: string | null,
  limit: number,
): { page: string[]; nextCursor: string | null } {
  const sorted = [...symbols].sort(compareText);
  const remaining = cursor === null ? sorted : sorted.filter((symbol) => compareText(symbol, cursor) > 0);
  const page = remaining.slice(0, limit);
  return { page, nextCursor: remaining.length > page.length ? page.at(-1) ?? null : null };
}

/** 查询串里的整数毫秒；`'bad'` 与「没给」严格区分，前者回 400 而不是静默忽略。 */
function integerOfQuery(raw: string | null): number | undefined | 'bad' {
  if (raw === null || raw === '') return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && Number.isInteger(value) ? value : 'bad';
}

function kindOfQuery(raw: string | null): DataKind | undefined | 'bad' {
  if (raw === null || raw === '') return undefined;
  return (DATA_KINDS as readonly string[]).includes(raw) ? raw as DataKind : 'bad';
}

function tfOfQuery(raw: string | null): Timeframe | undefined | 'bad' {
  if (raw === null || raw === '') return undefined;
  return lakeTimeframeOf(raw) ?? 'bad';
}

/**
 * 一个市场的标的清单：名录缓存优先（本地、不触网），没有缓存才问驱动。
 *
 * 读接口不该因为一次目录请求把设置页卡住：缓存存在时它同时也是调度器眼里的同一份事实。
 */
async function symbolsOfMarket(
  deps: LakeRouteDeps,
  venue: string,
  marketType: string,
): Promise<string[]> {
  // 只列可交易标的：BREAK/退市的行会让用户选到一个注定 400 的下载。
  const cached = deps.cache.instrumentsOf(venue, marketType)
    .filter((instrument) => isTradableStatus(instrument.status))
    .map((instrument) => instrument.symbol);
  if (cached.length > 0) return [...new Set(cached)].sort(compareText);
  const driver = deps.registry.get(venue, marketType);
  if (driver === undefined) return [];
  const live = await driver.bars.listInstruments().catch(() => undefined);
  if (live !== undefined && live.length > 0) {
    /*
     * 读路径的兜底也要**写回缓存**：标的搜索是多选弹窗里每次输入都发一次，若每次都
     * 直连上游重取整份目录，像 szse 这种按请求限速的源会在用户打字时被连续打十几枪，
     * 一旦某一次失败，弹窗就显示「没有匹配」，而湖里其实有目录。
     */
    try {
      deps.cache.replaceInstruments(live, deps.now());
    } catch {
      // 缓存正在重建/只读：这一次仍用实时结果，下一次读再走缓存。
    }
  }
  return [...new Set((live ?? [])
    .filter((instrument) => isTradableStatus(instrument.status))
    .map((instrument) => instrument.symbol))].sort(compareText);
}

/**
 * 当前 Intent 想要的序列 id（不做上游解析：用创建时的 selector 快照）。
 * 存储汇总拿它把「还没索引」的序列也列出来，保证和覆盖面板的序列数对得上。
 */
function knownSeriesOf(intents: readonly Intent[], deps: LakeRouteDeps): SeriesKey[] {
  const out = new Map<string, SeriesKey>();
  for (const intent of intents) {
    const market = deps.market(intent.venue, intent.marketType);
    if (market === undefined) continue;
    for (const symbol of intent.selector.symbols) {
      for (const kind of intent.kinds) {
        if (!market.kinds.includes(kind)) continue;
        for (const tf of intent.tfs) {
          if (!market.timeframes.includes(tf)) continue;
          const key: SeriesKey = { venue: intent.venue, marketType: intent.marketType, symbol, kind, tf };
          try { out.set(seriesIdOf(key), key); } catch { /* 非法路径段 */ }
        }
      }
    }
  }
  return [...out.values()];
}

/** 无参 reindex 的有界推进：一批最多 `REINDEX_BATCH` 条，单条失败只计数不打断。 */
async function reindexBatch(deps: LakeRouteDeps): Promise<{
  reindexed: number;
  done: boolean;
  remaining: number;
  failed: number;
}> {
  let reindexed = 0;
  let remaining = 0;
  let failed = 0;
  for await (const key of listSeriesDirs(deps.root)) {
    // 已经与盘一致的序列不占这一批的名额，否则重复调用永远停在目录开头。
    if (!await needsIndex(deps, key)) continue;
    if (reindexed + failed >= REINDEX_BATCH) {
      remaining += 1;
      continue;
    }
    try {
      await indexSeries({ root: deps.root, cache: deps.cache, warn: deps.warn }, key);
      reindexed += 1;
    } catch (error) {
      failed += 1;
      deps.warn(`[lake] 补索引失败 ${seriesIdOf(key)}: ${messageOf(error)}`);
    }
  }
  return { reindexed, done: remaining === 0, remaining, failed };
}

/** 这条序列的 part/tail 索引与磁盘是否已经不一致（与索引器的跳过判据同口径）。 */
async function needsIndex(deps: LakeRouteDeps, key: SeriesKey): Promise<boolean> {
  const seriesId = seriesIdOf(key);
  const rows = new Map(deps.cache.partsOf(seriesId).map((row) => [row.file, row]));
  for (const part of await listParts(seriesDir(deps.root, key))) {
    const row = rows.get(part.name);
    if (row === undefined || row.bytes !== part.bytes || row.mtime !== part.mtimeMs) return true;
  }
  const info = await stat(tailPath(deps.root, key)).catch(() => undefined);
  if (info === undefined || info.size === 0) return false;
  const tail = deps.cache.tailIndex(seriesId);
  return tail === undefined || tail.bytes !== info.size || tail.mtime !== info.mtimeMs;
}

/**
 * 只保留 Intent 仍在盘上的 intent 作用域暂停与完成事实。
 *
 * 删除 Intent 与并发写入之间有一条窄缝：清完事实之后，另一个请求仍可能给刚删掉的 id
 * 写一条暂停/完成。读侧不把这些孤儿当事实（否则 UI 会显示一个不存在的 Intent），
 * 写侧也不能因为「读不到 Intent」就拒绝暂停 —— 暂停的合法对象不止 Intent。
 */
function withoutOrphans(
  intents: readonly Intent[],
  suppressions: SuppressionsFile,
  completions: CompletionsFile,
): { suppressions: SuppressionsFile; completions: CompletionsFile } {
  const ids = new Set(intents.map((intent) => intent.id));
  return {
    suppressions: {
      version: 1,
      items: suppressions.items.filter(
        (item) => item.scope.kind !== 'intent' || ids.has(item.scope.intentId),
      ),
    },
    completions: {
      version: 1,
      items: Object.fromEntries(
        Object.entries(completions.items).filter(([id]) => ids.has(id)),
      ),
    },
  };
}

/**
 * 把一组 Intent 投成 wire 视图（一次读齐四份事实，避免 N 条 Intent 读 N 遍盘）。
 *
 * 序列行来自注入的 `seriesForIntent`（Task 13 起是真实解析器）；`blockedBy` 在这里
 * 按每个 Intent 自己的窗口填，`projectIntent` 只看自己那条 id。settlements 走
 * `readSettlements(root)`（与调度器同一读者）：结算事实只在这一个文件里，没有第二份缓存。
 */
async function viewsOf(
  deps: LakeRouteDeps,
  intents: readonly Intent[],
  now: number,
): Promise<IntentView[]> {
  const [suppressions, completions, attempts, settlements] = await Promise.all([
    deps.suppressions.read(),
    deps.completions.read(),
    deps.attempts.read(),
    /*
     * 结算是派生的展示事实，坏文件不该让任务列表整体 500：告警后按「没有结算」投影，
     * `finishedAt` 因此缺席，界面会把它显示成进行中。文件本身原样留在盘上，等修。
     */
    readSettlements(deps.root).catch((error: unknown) => {
      deps.warn(`[lake] 结算文件读不出来，按没有结算处理：${messageOf(error)}`);
      return undefined;
    }),
  ]);
  const active = withoutOrphans(intents, suppressions, completions);
  // 分桶一次，别让 blockedBy 对每一行重扫整份日志（见 blockedFor 的注释）。
  const buckets = bucketAttempts(attempts);
  /*
   * 每条 Intent 的序列解析互不依赖，必须并发。串行时一个 5224 标的的任务冷索引
   * 要十几秒，页面 10s 超时后就把整页判成「读不到下载事实」；并发后冷读时间由
   * 最慢的一条决定，而不是所有 Intent 相加。
   */
  return Promise.all(intents.map(async (intent): Promise<IntentView> => {
    const market = deps.market(intent.venue, intent.marketType);
    const completion = completionOf(active.completions, intent.id);
    const settlement = settlements !== undefined && Object.hasOwn(settlements.items, intent.id)
      ? settlements.items[intent.id]
      : undefined;
    const own = buckets.byIntent.get(intent.id) ?? [];
    const lastAttempt = lastAttemptOf(own, intent.id);
    const attemptsPerMinute = own.filter((event) =>
      event.type === 'attempt'
      && event.at > now - 60_000
      && event.at <= now).length;
    const rows = await deps.seriesForIntent(intent, { completion });
    const rowsWithBlocked = withBlockedBy({
      rows,
      intents: [intent],
      attemptsBySeries: buckets.bySeries,
      retriesByIntent: buckets.retries,
      completions: active.completions,
      market: (venue, marketType) => deps.market(venue, marketType),
      now,
    });
    return projectIntent({
      intent,
      series: rowsWithBlocked,
      market,
      suppressions: active.suppressions,
      completion,
      ...(settlement === undefined ? {} : { settlement }),
      ...(lastAttempt === undefined ? {} : { lastAttempt }),
      now,
    });
  }));
}

/** 轻量视图：Intent 本身 + 不需要展开序列的状态事实。 */
interface BriefIntentView {
  readonly id: string;
  readonly venue: string;
  readonly marketType: string;
  readonly target: Target;
  readonly selector: { readonly kind: Selector['kind']; readonly rank?: number; readonly symbolCount: number };
  readonly kinds: readonly DataKind[];
  readonly tfs: readonly Timeframe[];
  readonly createdAt: number;
  readonly startedAt: number;
  readonly state: IntentState;
  readonly reason?: BlockedReason;
  readonly attemptsPerMinute: number;
  readonly finishedAt?: number;
  readonly detail?: string;
  readonly lastAttempt?: AttemptSummary;
}

/**
 * 轻量投影：Intent 本身 + 暂停/完成/结算/尝试推得出的状态。
 *
 * **不展开序列**。完整视图要逐条序列补索引、解析覆盖，一个 5224 标的的任务就是
 * 几十秒的量级；列表页与 agent 回执只需要「有哪些任务、走到哪」，逐序列真相走
 * `/lake/series` 分页。代价是 `failed`（所有序列被挡死）与 `blocked(indexing)`
 * 看不到 —— 这两个分支只有覆盖事实能回答，这里按 queued/running 呈现。
 */
async function briefViewsOf(
  deps: LakeRouteDeps,
  intents: readonly Intent[],
  now: number,
): Promise<BriefIntentView[]> {
  const [suppressions, completions, attempts, settlements] = await Promise.all([
    deps.suppressions.read(),
    deps.completions.read(),
    deps.attempts.read(),
    readSettlements(deps.root).catch((error: unknown) => {
      deps.warn(`[lake] 结算文件读不出来，按没有结算处理：${messageOf(error)}`);
      return undefined;
    }),
  ]);
  const active = withoutOrphans(intents, suppressions, completions);
  const buckets = bucketAttempts(attempts);
  return intents.map((intent): BriefIntentView => {
    const market = deps.market(intent.venue, intent.marketType);
    const completion = completionOf(active.completions, intent.id);
    const settlement = settlements !== undefined && Object.hasOwn(settlements.items, intent.id)
      ? settlements.items[intent.id]
      : undefined;
    const own = buckets.byIntent.get(intent.id) ?? [];
    const lastAttempt = lastAttemptOf(own, intent.id);
    const attemptsPerMinute = own.filter((event) =>
      event.type === 'attempt'
      && event.at > now - 60_000
      && event.at <= now).length;

    let state: IntentState;
    let reason: BlockedReason | undefined;
    if (isSuppressed(active.suppressions, { intentId: intent.id })) {
      state = 'paused';
    } else if (settlement !== undefined) {
      state = 'done';
    } else if (market === undefined) {
      state = 'blocked';
      reason = 'venue-unavailable';
    } else if (impossibleForMarket(intent, market)) {
      state = 'blocked';
      reason = 'unsupported';
    } else if (completion !== undefined) {
      state = 'done';
    } else if (intent.target.kind === 'follow') {
      state = attemptsPerMinute > 0 ? 'running' : 'live';
    } else {
      state = attemptsPerMinute > 0 ? 'running' : 'queued';
    }

    const detail = settlement === undefined ? lastAttempt?.message : settlement.detail;
    return {
      id: intent.id,
      venue: intent.venue,
      marketType: intent.marketType,
      target: intent.target,
      selector: {
        kind: intent.selector.kind,
        ...(intent.selector.rank === undefined ? {} : { rank: intent.selector.rank }),
        symbolCount: intent.selector.symbols.length,
      },
      kinds: intent.kinds,
      tfs: intent.tfs,
      createdAt: intent.createdAt,
      startedAt: intent.createdAt,
      state,
      ...(reason === undefined ? {} : { reason }),
      attemptsPerMinute,
      ...(settlement?.finishedAt === undefined ? {} : { finishedAt: settlement.finishedAt }),
      ...(detail === undefined ? {} : { detail }),
      ...(lastAttempt === undefined ? {} : { lastAttempt }),
    };
  });
}

/**
 * 写接口的轻量回执（`?view=brief`）。
 *
 * 动作只要「改完的状态」，而完整投影对全市场 Intent 是几十秒的量级；带这个参数的
 * 调用方明确表示不展开序列。页面不带它，仍拿完整视图。
 */
async function replyBrief(
  res: HttpResponseLike,
  deps: LakeRouteDeps,
  revision: number,
  intent: Intent,
  now: number,
  status = 200,
): Promise<void> {
  const [view] = await briefViewsOf(deps, [intent], now);
  sendJson(res, status, { ...envelopeOf(deps, revision), intent: view });
}

/** 建完/改完回一条完整的视图，而不是只回 id —— 前端要拿它直接画状态。 */
async function replyIntent(
  res: HttpResponseLike,
  deps: LakeRouteDeps,
  revision: number,
  intent: Intent,
  now: number,
): Promise<void> {
  const views = await viewsOf(deps, [intent], now);
  sendJson(res, 202, { ...envelopeOf(deps, revision), intent: views[0] });
}

/**
 * 创建动作的**轻量**回执：只回 `id`。
 *
 * 202 的客户端契约只保证 `intent.id`（`createdOf` 也是这么写的）。完整视图要展开
 * 每条序列的覆盖：5224 标的的 Intent 实测十几秒，把一次「创建」拖成页面超时，
 * 用户看到的就是「点确定后卡住」。界面显式带 `?view=brief`，进度改由
 * `/intents/:id` 轮询；不带这个参数时仍是完整视图，agent 动作与既有调用方不受影响。
 */
function replyCreated(
  res: HttpResponseLike,
  deps: LakeRouteDeps,
  revision: number,
  intent: Intent,
): void {
  sendJson(res, 202, { ...envelopeOf(deps, revision), intent: { id: intent.id } });
}

/**
 * 三个业务入口共用的建 Intent 流程。
 *
 * 路由只做校验/归一/转发：selector 的 `all` / `rank` 必须由调用点解析（`resolveSeries`），
 * 这里**不**猜标的。`to` 的语义由 action 决定：range 必须有、latest/follow 必须没有。
 */
/**
 * 立刻踢一拍调度器：新 Intent 不该等下一个兜底 tick 才第一次取数。
 * tick 自带 in-flight 守卫；fire-and-forget，不拖慢 202 回执。
 */
function kickScheduler(deps: LakeRouteDeps): void {
  void deps.scheduler.tick().catch((error: unknown) => {
    deps.warn(`[lake] 创建后立即调度失败：${messageOf(error)}`);
  });
}

async function handleCreate(
  req: HttpRequestLike,
  res: HttpResponseLike,
  action: 'static' | 'latest' | 'follow',
  deps: LakeRouteDeps,
): Promise<void> {
  if (readOnlyGuard(deps, res)) return;
  const body = await bodyOf(req, res);
  if (body === undefined) return;
  const now = deps.now();
  /*
   * 界面创建只要 id（随后轮询进度），显式带 `?view=brief`；默认仍是完整视图，
   * 这样 agent 动作与既有调用方的回执形状不变。查询串不影响路由匹配。
   */
  const wantsBrief = queryOf(req.url).get('view') === 'brief';

  /*
   * 幂等重放必须在 selector 解析与上限之前：客户端重试时带上的 body 可能已经过期
   * （目录不可用、上限收紧），这时该返回原来那条 Intent，而不是一个 400。
   * 与 `createIntent` 的口径一致（它也是在输入校验之前命中的）。
   */
  const requestId = body['requestId'];
  if (requestId !== undefined && (typeof requestId !== 'string' || requestId === '')) {
    sendError(res, 400, 'bad-request', 'requestId 必须是非空字符串。');
    return;
  }
  if (typeof requestId === 'string') {
    const file = await deps.intents.read();
    const existing = file.intents.find((intent) => intent.requestId === requestId);
    if (existing !== undefined) {
      if (wantsBrief) replyCreated(res, deps, file.revision, existing);
      else await replyIntent(res, deps, file.revision, existing, now);
      return;
    }
  }

  const venue = body['venue'];
  if (typeof venue !== 'string' || venue === '') {
    sendError(res, 400, 'bad-request', 'venue 必须是非空字符串。');
    return;
  }
  const marketType = body['marketType'];
  if (typeof marketType !== 'string' || marketType === '') {
    sendError(res, 400, 'bad-request', 'marketType 必须是非空字符串。');
    return;
  }
  const from = integerOf(body['from']);
  if (from === undefined) {
    sendError(res, 400, 'bad-request', 'from 必须是整数毫秒。');
    return;
  }
  if (from > now) {
    sendError(res, 400, 'bad-request', 'from 不能晚于现在。');
    return;
  }
  const rawTo = body['to'];
  let target: Target;
  if (action === 'static') {
    const to = integerOf(rawTo);
    if (to === undefined) {
      sendError(res, 400, 'bad-target', 'static 下载必须带整数毫秒 to。');
      return;
    }
    if (to < from) {
      sendError(res, 400, 'bad-target', 'to 必须不早于 from。');
      return;
    }
    if (to > now) {
      sendError(res, 400, 'bad-target', 'static 下载的 to 不能晚于现在（要追最新请用 latest/subscriptions）。');
      return;
    }
    target = { kind: 'range', from, to };
  } else {
    if (rawTo !== undefined) {
      sendError(res, 400, 'bad-target', `${action} 不接受 to（latest/follow 的终点由调度器算）。`);
      return;
    }
    target = { kind: action === 'latest' ? 'latest' : 'follow', from };
  }

  const kinds = kindsOf(body['kinds']);
  if (kinds === undefined) {
    sendError(res, 400, 'bad-request', 'kinds 必须是非空的已知行情族数组。');
    return;
  }
  const tfs = tfsOf(body['tfs']);
  if (tfs === undefined) {
    sendError(res, 400, 'bad-request', 'tfs 必须是非空的已知周期数组。');
    return;
  }
  /*
   * 市场已经声明了自己支持的 kind/tf，创建入口就该按它收口：不支持的组合一旦写进
   * Intent，调度器只会每一拍裁掉它、永远不写完成，用户看到的就是一条永远 blocked /
   * backfilling 的下载。市场未注册时仍然放行（走 venue-unavailable），保持旧行为。
   */
  const market = deps.market(venue, marketType);
  if (market !== undefined) {
    const badKinds = kinds.filter((kind) => !market.kinds.includes(kind));
    const badTfs = tfs.filter((tf) => !market.timeframes.includes(tf));
    if (badKinds.length > 0 || badTfs.length > 0) {
      const unsupported = [
        ...(badKinds.length === 0 ? [] : [`kind ${badKinds.join('/')}`]),
        ...(badTfs.length === 0 ? [] : [`周期 ${badTfs.join('/')}`]),
      ].join('、');
      sendError(
        res,
        400,
        'bad-target',
        `市场 ${venue}:${marketType} 不支持${unsupported}（支持 kind ${market.kinds.join('/')}、周期 ${market.timeframes.join('/')}）。`,
      );
      return;
    }
  }
  const requested = selectorInputOf(body['selector']);
  if (requested === undefined) {
    sendError(res, 400, 'bad-selector', 'selector 必须是 {kind:"list",symbols} / {kind:"all"} / {kind:"rank",rank}。');
    return;
  }
  let symbols: readonly string[];
  if (requested.kind === 'list') {
    // body 里是原始写法（ccxt 的 `BTC/USDT`），进 Intent 前落成湖的路径安全写法。
    symbols = requested.symbols.map(lakeSymbolOf);
  } else {
    try {
      symbols = await deps.resolveSeries({ venue, marketType, selector: requested });
    } catch (error) {
      sendError(res, 400, 'bad-selector', `标的解析失败：${messageOf(error)}`);
      return;
    }
  }
  const unique = [...new Set(symbols)];
  if (unique.length === 0) {
    sendError(res, 400, 'empty-selection', 'selector 解析后没有任何标的。');
    return;
  }

  // follow 的 selector 每轮重新解析（清单固定也不改变这一点），只有一次性动作才冻结快照。
  const frozen = action !== 'follow';
  const selector: Selector = {
    kind: requested.kind,
    symbols: unique,
    ...(requested.kind === 'rank' ? { rank: requested.rank } : {}),
    frozen,
    resolvedAt: now,
  };
  /*
   * 建之前先去重/合并：重复点「补齐缺口」不该留下一条条窗口重叠的 Intent。
   * 包含（含已 done）直接复用；同标的的 range 窗口重叠/相邻就并到并集。
   */
  try {
    const [intentsFile, suppressionsFile, settlementsFile] = await Promise.all([
      deps.intents.read(),
      deps.suppressions.read(),
      readSettlements(deps.root).catch(() => undefined),
    ]);
    const doneIds = new Set<string>(
      settlementsFile === undefined
        ? []
        : Object.entries(settlementsFile.items)
          .filter(([, value]) => value.status === 'done')
          .map(([id]) => id),
    );
    const suppressedIds = new Set<string>(
      suppressionsFile.items
        .filter((item) => item.scope.kind === 'intent')
        .map((item) => (item.scope as { readonly intentId: string }).intentId),
    );
    const decision = dedupeIntent(
      intentsFile.intents,
      { venue, marketType, kinds, tfs, target, symbols: unique },
      { doneIds, suppressedIds, now },
    );
    if (decision.kind === 'reuse') {
      kickScheduler(deps);
      if (wantsBrief) replyCreated(res, deps, intentsFile.revision, decision.intent);
      else await replyIntent(res, deps, intentsFile.revision, decision.intent, now);
      return;
    }
  } catch (error) {
    // 去重是优化，不是正确性门槛：读/合并失败就照常新建。
    deps.warn(`[lake] 去重合并失败，按新建处理：${messageOf(error)}`);
  }

  let created: { intent: Intent; revision: number };
  try {
    created = await deps.intents.create({
      ...(typeof requestId === 'string' ? { requestId } : {}),
      venue,
      marketType,
      target,
      selector,
      kinds,
      tfs,
    }, now);
  } catch (error) {
    sendError(res, 400, 'bad-intent', messageOf(error));
    return;
  }
  kickScheduler(deps);
  if (wantsBrief) replyCreated(res, deps, created.revision, created.intent);
  else await replyIntent(res, deps, created.revision, created.intent, now);
}

/**
 * `/lake/intents` 的短缓存。
 *
 * 页面每 5 秒轮询一次，而一次完整投影在冷索引时要几秒；缓存按 **revision** 失效，
 * 所以写操作（暂停/删除/新建）立刻能看到新视图，只有纯读的轮询会命中。6 秒 TTL
 * 覆盖一次 5 秒轮询，避免冷索引把页面推到 10 秒超时；超过 TTL 再按真实事实重算。
 */
const INTENTS_VIEW_CACHE_MS = 6_000;
const intentsViewCache = new Map<string, { revision: number; at: number; views: IntentView[] }>();

/** 处理一个 `/lake/*` 请求。
 * @returns 是否已处理；未匹配返回 `false`（上层 404）。
 */
export async function handleLakeRoute(
  req: HttpRequestLike,
  res: HttpResponseLike,
  route: string,
  deps: LakeRouteDeps,
): Promise<boolean> {
  const method = (req.method ?? 'GET').toUpperCase();
  // 写入口可能不递增 intents.revision（暂停/重试是别的文件），视图缓存必须显式失效。
  if (method !== 'GET' && method !== 'HEAD') intentsViewCache.delete(deps.root);

  if (route === '/lake/attempts/stats' && (method === 'GET' || method === 'HEAD')) {
    sendJson(res, 200, { ...envelopeOf(deps, 0), ...attemptStats(deps.root) });
    return true;
  }
  if (route === '/lake/attempts/prune' && method === 'POST') {
    if (readOnlyGuard(deps, res)) return true;
    const body = await bodyOf(req, res);
    if (body === undefined) return true;
    const days = integerOf(body['retentionDays']) ?? 30;
    const hours = integerOf(body['orphanGraceHours']) ?? 24;
    const keepRecent = integerOf(body['keepRecent']) ?? 200_000;
    const result = await pruneAttempts(deps.root, {
      now: deps.now(),
      retentionMs: Math.max(0, days) * 86_400_000,
      orphanGraceMs: Math.max(0, hours) * 3_600_000,
      keepRecent: Math.max(1, keepRecent),
      compact: body['compact'] !== false,
    });
    sendJson(res, 200, { ...envelopeOf(deps, 0), ...result });
    return true;
  }
  if (route === '/lake/status' && (method === 'GET' || method === 'HEAD')) {
    const venues = await Promise.all(deps.registry.list().flatMap((driver) => driver.marketTypes.map(
      async (marketType) => {
        const status = await deps.health(driver.id, marketType);
        return {
          venue: driver.id,
          marketType,
          state: status.state,
          lastClosedBar: status.lastClosedBar ?? undefined,
          lagMs: status.lagMs ?? undefined,
          pendingJobs: status.pendingJobs,
          rateLimitedUntil: status.rateLimitedUntil ?? undefined,
          lastError: status.lastError ?? undefined,
        };
      },
    )));
    sendJson(res, 200, {
      root: deps.root,
      readOnly: deps.readOnly(),
      venues,
      cache: { bytes: deps.cache.dbBytes(), series: deps.cache.seriesCount() },
      /*
       * 读侧的命中率:与 `/health` 同一个快照函数,口径只能有一份。湖如果空转,
       * 这里 `hits.lake` 会一直是 0 —— 排查时先看这个数,再看 `venues` 的 pendingJobs。
       */
      stats: lakeStats().snapshot(),
    });
    return true;
  }

  if (route === '/lake/venues' && (method === 'GET' || method === 'HEAD')) {
    sendJson(res, 200, {
      drivers: deps.registry.list().map((driver) => ({
        id: driver.id,
        marketTypes: driver.marketTypes,
        kinds: driver.kinds,
        weightPerMinute: driver.bars.limits.weightPerMinute,
      })),
    });
    return true;
  }

  // ── 事实读接口：series / coverage / markets / symbols / storage ──────────
  if (route === '/lake/series' && (method === 'GET' || method === 'HEAD')) {
    const query = queryOf(req.url);
    const file = await deps.intents.read();
    const now = deps.now();
    const [attempts, completions] = await Promise.all([deps.attempts.read(), deps.completions.read()]);
    const cursor = query.get('cursor');
    const limit = seriesLimitOf(query.get('limit'));
    const kindFilter = kindOfQuery(query.get('kind'));
    if (kindFilter === 'bad') {
      sendError(res, 400, 'bad-request', 'kind 不是已知行情族。');
      return true;
    }
    const tfFilter = tfOfQuery(query.get('tf'));
    if (tfFilter === 'bad') {
      sendError(res, 400, 'bad-request', 'tf 不是已知周期。');
      return true;
    }

    let rows: readonly SeriesView[];
    let nextCursor: string | null;
    let intents: readonly Intent[];
    const intentId = query.get('intentId');
    if (intentId !== null) {
      const intent = file.intents.find((candidate) => candidate.id === intentId);
      if (intent === undefined) {
        sendError(res, 404, 'not-found', `Intent 不存在：${intentId}`);
        return true;
      }
      const symbols = await deps.intentSymbols(intent);
      // 窗口来自 Intent 的 target：调用方再给 from/to 会被静默忽略，等于回答了另一个问题。
      if (query.get('from') !== null || query.get('to') !== null) {
        sendError(res, 400, 'bad-request', 'intentId 模式的窗口由 Intent 决定，不接受 from/to。');
        return true;
      }
      const queried = query.get('symbol');
      const wanted = queried === null ? undefined : lakeSymbolOf(queried);
      const filtered = wanted === undefined ? symbols : symbols.filter((symbol) => symbol === wanted);
      const page = pageSymbols(filtered, cursor, limit);
      const resolved = await deps.seriesForIntent(intent, {
        symbols: page.page,
        completion: completionOf(completions, intent.id),
      });
      rows = resolved.filter((row) =>
        (kindFilter === undefined || row.kind === kindFilter)
        && (tfFilter === undefined || row.tf === tfFilter));
      nextCursor = page.nextCursor;
      intents = [intent];
    } else {
      const from = integerOfQuery(query.get('from'));
      const to = integerOfQuery(query.get('to'));
      if (from === 'bad' || to === 'bad') {
        sendError(res, 400, 'bad-request', 'from/to 必须是整数毫秒。');
        return true;
      }
      const venue = query.get('venue') ?? undefined;
      const marketType = query.get('marketType') ?? undefined;
      const rawSymbol = query.get('symbol');
      const symbol = rawSymbol === null || rawSymbol === '' ? undefined : lakeSymbolOf(rawSymbol);
      const cached = await deps.listSeries({
        ...(venue === undefined ? {} : { venue }),
        ...(symbol === undefined ? {} : { symbol }),
      }).catch(() => []);
      const page = await listSeriesPage(
        resolverDepsOf(deps),
        {
          ...(venue === undefined ? {} : { venue }),
          ...(marketType === undefined ? {} : { marketType }),
          ...(symbol === undefined ? {} : { symbol }),
          ...(kindFilter === undefined ? {} : { kind: kindFilter }),
          ...(tfFilter === undefined ? {} : { tf: tfFilter }),
          ...(from === undefined ? {} : { from }),
          ...(to === undefined ? {} : { to }),
        },
        file.intents,
        { limit, ...(cursor === null ? {} : { cursor }), cached },
      );
      rows = page.rows;
      nextCursor = page.nextCursor;
      intents = file.intents;
    }
    const buckets = bucketAttempts(attempts);
    sendJson(res, 200, {
      ...envelopeOf(deps, file.revision),
      series: wireSeries(withBlockedBy({
        rows,
        intents,
        attemptsBySeries: buckets.bySeries,
        retriesByIntent: buckets.retries,
        completions,
        market: deps.market,
        now,
      })),
      nextCursor,
    });
    return true;
  }

  if (route === '/lake/coverage' && (method === 'GET' || method === 'HEAD')) {
    const query = queryOf(req.url);
    const textOf = (name: string): string | undefined => {
      const raw = query.get(name)?.trim() ?? '';
      return raw === '' ? undefined : raw;
    };
    const venue = textOf('venue');
    const marketType = textOf('marketType');
    const symbol = textOf('symbol');
    const kind = textOf('kind');
    const tf = textOf('tf');
    let key: SeriesKey | undefined;
    let failure: unknown;
    try {
      if (venue !== undefined && marketType !== undefined && symbol !== undefined
        && kind !== undefined && tf !== undefined) {
        // 结构化优先：五段身份已经分开，不再让调用方拼 seriesId。
        key = seriesKeyOfParts({
          venue,
          marketType,
          symbol: lakeSymbolOf(symbol),
          kind: kind as DataKind,
          tf: tf as Timeframe,
        });
      }
    } catch (error) {
      failure = error;
    }
    if (key === undefined) {
      if (failure !== undefined) {
        sendError(res, 400, 'bad-series-id', messageOf(failure));
      } else {
        sendError(res, 400, 'bad-request', '需要 venue/marketType/symbol/kind/tf 全套。');
      }
      return true;
    }
    const file = await deps.intents.read();
    const from = integerOfQuery(query.get('from'));
    const to = integerOfQuery(query.get('to'));
    if (from === 'bad' || to === 'bad') {
      sendError(res, 400, 'bad-request', 'from/to 必须是整数毫秒。');
      return true;
    }
    const [attempts, completions] = await Promise.all([deps.attempts.read(), deps.completions.read()]);
    const row = await seriesCoverage(resolverDepsOf(deps), key, file.intents, {
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
    });
    const buckets = bucketAttempts(attempts);
    const [tagged] = withBlockedBy({
      rows: [row],
      intents: file.intents,
      attemptsBySeries: buckets.bySeries,
      retriesByIntent: buckets.retries,
      completions,
      market: deps.market,
      now: deps.now(),
    });
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), series: wireSeriesRow(tagged!) });
    return true;
  }

  /*
   * 市场级覆盖聚合：矩阵/缺口一次算完，客户端不再翻 40 页 series。
   * 分母 = 市场标的 × kinds × timeframes；分子 = 最近两天有落盘水位的序列。
   */
  const coverageMatch = /^\/lake\/markets\/([^/]+)\/([^/]+)\/coverage$/.exec(route);
  if (coverageMatch !== null && (method === 'GET' || method === 'HEAD')) {
    const venue = decodeURIComponent(coverageMatch[1]!);
    const marketType = decodeURIComponent(coverageMatch[2]!);
    const market = deps.market(venue, marketType);
    if (market === undefined) {
      sendError(res, 404, 'not-found', `市场不存在：${venue}:${marketType}`);
      return true;
    }
    const file = await deps.intents.read();
    const symbols = deps.cache.instrumentMarkets()
      .find((row) => row.venue === venue && row.marketType === marketType)?.count ?? 0;
    const recentFloor = deps.now() - 2 * 24 * 60 * 60 * 1_000;
    /*
     * 聚合结果放 `_cache/lake.sqlite` 的 meta（可删可重建），key 带水位签名。
     * 水位 = series 数 + 最大 lastTs + 名录刷新时刻：任何一个变了都重算，
     * 没变就直接回缓存的那份，避免每次打开台账都扫一遍 series_state。
     */
    const allSeries = deps.cache.allSeries();
    let maxLastTs = 0;
    for (const state of allSeries) if (state.lastTs > maxLastTs) maxLastTs = state.lastTs;
    const watermark = `${allSeries.length}:${maxLastTs}:${deps.cache.instrumentFetchedAt()}:${symbols}:${market.kinds.length}:${market.timeframes.length}`;
    const cacheKey = `coverage:${marketKeyOf(venue, marketType)}`;
    const cached = deps.cache.meta(cacheKey);
    if (cached !== undefined) {
      try {
        const parsed = JSON.parse(cached) as { watermark?: string; payload?: Record<string, unknown> };
        if (parsed.watermark === watermark && parsed.payload !== undefined) {
          sendJson(res, 200, { ...envelopeOf(deps, file.revision), ...parsed.payload });
          return true;
        }
      } catch {
        // 坏缓存当没有；下面重算并覆盖。
      }
    }
    const ready = new Set<string>();
    const bytesByCell = new Map<string, number>();
    for (const state of allSeries) {
      const key = seriesKeyOf(state);
      if (key === undefined) continue;
      if (key.venue !== venue || key.marketType !== marketType) continue;
      const cellId = `${key.kind}:${key.tf}`;
      if (state.lastTs >= recentFloor) ready.add(`${cellId}:${key.symbol}`);
      bytesByCell.set(cellId, (bytesByCell.get(cellId) ?? 0) + (Number.isFinite(state.bytes) ? state.bytes : 0));
    }
    const cells = market.kinds.flatMap((kind) => market.timeframes.map((tf) => {
      const cellId = `${kind}:${tf}`;
      let done = 0;
      for (const id of ready) if (id.startsWith(`${cellId}:`)) done += 1;
      return { kind, tf, done, total: symbols, bytes: bytesByCell.get(cellId) ?? 0 };
    }));
    const overallDone = cells.reduce((sum, cell) => sum + cell.done, 0);
    const overallTotal = symbols * market.kinds.length * market.timeframes.length;
    const gaps = cells
      .filter((cell) => cell.done < cell.total)
      .map((cell) => ({ kind: cell.kind, tf: cell.tf, symbols: cell.total - cell.done, segments: 0, bytes: cell.bytes }));
    const payload = {
      venue,
      marketType,
      symbols,
      kinds: market.kinds,
      timeframes: market.timeframes,
      overall: { done: overallDone, total: overallTotal, pct: overallTotal === 0 ? 0 : Math.round((overallDone / overallTotal) * 100) },
      cells,
      gaps,
    };
    deps.cache.setMeta(cacheKey, JSON.stringify({ watermark, payload }));
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), ...payload });
    return true;
  }

  /*
   * 补索引：用户在台账点「补齐数据」时按市场范围重扫索引，把逐段缺口算实。
   * 之前 `/coverage` 只给「最近两天有没有水位」的初始值；这里才读 part/tail 索引。
   */
  if (coverageMatch !== null && method === 'POST') {
    if (deps.readOnly()) {
      sendError(res, 409, 'read-only', '只读实例不能补索引。');
      return true;
    }
    const venue = decodeURIComponent(coverageMatch[1]!);
    const marketType = decodeURIComponent(coverageMatch[2]!);
    const market = deps.market(venue, marketType);
    if (market === undefined) {
      sendError(res, 404, 'not-found', `市场不存在：${venue}:${marketType}`);
      return true;
    }
    const file = await deps.intents.read();
    const symbols = deps.cache.instrumentMarkets()
      .find((row) => row.venue === venue && row.marketType === marketType)?.count ?? 0;
    const keys: SeriesKey[] = [];
    for (const state of deps.cache.allSeries()) {
      // 身份列由写入/回填给出；坏 id 的列是空串，与以前解析失败同样跳过。
      const key = seriesKeyOf(state);
      if (key !== undefined && key.venue === venue && key.marketType === marketType) keys.push(key);
    }
    const ready = new Set<string>();
    const segmentsByCell = new Map<string, number>();
    const bytesByCell = new Map<string, number>();
    const resolver = resolverDepsOf(deps);
    for (const key of keys) {
      const resolution = await resolveCoverageWithSummary(resolver, key, { from: 0, to: deps.now() });
      const cellId = `${key.kind}:${key.tf}`;
      const complete = resolution.segments.length > 0
        && resolution.segments.every((segment) => segment.status !== 'missing' && segment.status !== 'unknown');
      if (complete) ready.add(`${cellId}:${key.symbol}`);
      segmentsByCell.set(cellId, (segmentsByCell.get(cellId) ?? 0) + resolution.segments.filter((segment) => segment.status === 'missing').length);
      if (resolution.summary !== undefined) bytesByCell.set(cellId, (bytesByCell.get(cellId) ?? 0) + resolution.summary.bytes);
    }
    const cells = market.kinds.flatMap((kind) => market.timeframes.map((tf) => {
      const cellId = `${kind}:${tf}`;
      let done = 0;
      for (const id of ready) if (id.startsWith(`${cellId}:`)) done += 1;
      return { kind, tf, done, total: symbols, bytes: bytesByCell.get(cellId) ?? 0 };
    }));
    const overallDone = cells.reduce((sum, cell) => sum + cell.done, 0);
    const overallTotal = symbols * market.kinds.length * market.timeframes.length;
    const gaps = cells
      .filter((cell) => cell.done < cell.total)
      .map((cell) => ({
        kind: cell.kind,
        tf: cell.tf,
        symbols: cell.total - cell.done,
        segments: segmentsByCell.get(`${cell.kind}:${cell.tf}`) ?? 0,
        bytes: cell.bytes,
      }));
    const payload = {
      venue,
      marketType,
      symbols,
      kinds: market.kinds,
      timeframes: market.timeframes,
      overall: { done: overallDone, total: overallTotal, pct: overallTotal === 0 ? 0 : Math.round((overallDone / overallTotal) * 100) },
      cells,
      gaps,
    };
    let maxLastTs = 0;
    for (const state of deps.cache.allSeries()) if (state.lastTs > maxLastTs) maxLastTs = state.lastTs;
    const watermark = `${keys.length}:${maxLastTs}:${deps.cache.instrumentFetchedAt()}:${symbols}:${market.kinds.length}:${market.timeframes.length}`;
    deps.cache.setMeta(`coverage:${marketKeyOf(venue, marketType)}`, JSON.stringify({ watermark, payload }));
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), ...payload });
    return true;
  }

  if (route === '/lake/markets' && (method === 'GET' || method === 'HEAD')) {
    const file = await deps.intents.read();
    const counts = new Map<string, number>();
    for (const row of deps.cache.instrumentMarkets()) {
      counts.set(marketKeyOf(row.venue, row.marketType), row.count);
    }
    const markets: MarketView[] = [];
    for (const driver of deps.registry.list()) {
      for (const marketType of driver.marketTypes) {
        const market = deps.market(driver.id, marketType);
        if (market === undefined) continue;
        const status = await deps.health(driver.id, marketType);
        const indexed = counts.get(`${driver.id}:${marketType}`) ?? 0;
        /*
         * 索引里一个都没有时改问上游一次（只读，不写盘）：名录刷新失败/还没跑的新湖上，
         * 这里如实报 0 会让「新建下载」把整个市场当成不可选。`listInstruments` 本来就是
         * 目录的权威，读一次比编一个数便宜。
         */
        // 不要在这里逐市场问上游：ccxt 有 200+ 市场，串行 listInstruments 会让
        // `/markets` 变成分钟级，前端永远停在「正在读取下载任务」。索引没建就如实报
        // 0 + symbolsIndexed:false，由后台名录刷新补；符号选择器仍走实时接口。
        const symbols = indexed;
        markets.push({
          venue: driver.id,
          marketType,
          label: market.label,
          symbols,
          symbolsIndexed: indexed > 0,
          kinds: market.kinds,
          timeframes: market.timeframes,
          calendar: market.calendar,
          enabled: true,
          health: {
            state: status.state,
            backoffUntil: status.rateLimitedUntil ?? null,
            lastError: status.lastError ?? null,
            lastClosedBar: status.lastClosedBar ?? null,
            lagMs: status.lagMs ?? null,
            pendingJobs: status.pendingJobs,
            rate: {
              // 驱动只声明权重；bar/请求速率不是契约字段，缺省写 null 而不是编一个数。
              barsPerMinute: null,
              requestsPerMinute: null,
              weightPerMinute: driver.bars.limits.weightPerMinute,
            },
          },
        });
      }
    }
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), markets });
    return true;
  }

  const symbolRoute = /^\/lake\/markets\/([^/]+)\/([^/]+)\/symbols$/.exec(route);
  if (symbolRoute !== null && (method === 'GET' || method === 'HEAD')) {
    const venue = safeDecode(symbolRoute[1]!);
    const marketType = safeDecode(symbolRoute[2]!);
    const market = deps.market(venue, marketType);
    if (market === undefined) {
      sendError(res, 404, 'market-not-found', `市场未注册：${venue}:${marketType}`);
      return true;
    }
    const query = queryOf(req.url);
    const requestedOrder = query.get('order') ?? 'symbol';
    if (requestedOrder !== 'symbol' && requestedOrder !== 'volume') {
      sendError(res, 400, 'bad-order', 'order 只能是 symbol 或 volume。');
      return true;
    }
    const q = (query.get('q') ?? '').trim().toLowerCase();
    const cursor = query.get('cursor');
    const limit = symbolsLimitOf(query.get('limit'));
    const file = await deps.intents.read();
    let symbols = (await symbolsOfMarket(deps, venue, marketType)).map(wireSymbolOf);
    if (q !== '') symbols = symbols.filter((symbol) => symbol.toLowerCase().includes(q));

    // 只有市场真的提供了成交量才按量排；否则如实在响应里回报实际生效的顺序。
    let order: 'symbol' | 'volume' = 'symbol';
    if (requestedOrder === 'volume' && market.volumeOf !== undefined) {
      const volumeOf = market.volumeOf;
      const scored = await Promise.all(symbols.map(async (symbol) => ({
        symbol,
        volume: await volumeOf(symbol).catch(() => undefined),
      })));
      scored.sort((left, right) =>
        (right.volume ?? Number.NEGATIVE_INFINITY) - (left.volume ?? Number.NEGATIVE_INFINITY)
        || compareText(left.symbol, right.symbol));
      symbols = scored.map((entry) => entry.symbol);
      order = 'volume';
    } else {
      symbols = [...symbols].sort(compareText);
    }

    let page: string[];
    let nextCursor: string | null;
    if (order === 'symbol') {
      // 标的顺序是稳定 keyset：cursor 是上一页最后一个标的；不存在则从头开始。
      const found = cursor === null ? 0 : symbols.findIndex((symbol) => compareText(symbol, cursor) > 0);
      const start = found < 0 ? symbols.length : found;
      page = symbols.slice(start, start + limit);
      nextCursor = start + page.length < symbols.length ? page.at(-1) ?? null : null;
    } else {
      // 成交量顺序不是稳定 keyset：cursor 只能是 offset（`"0"`, `"10"`, …）。
      const start = cursor === null ? 0 : offsetOfCursor(cursor);
      if (start === undefined) {
        sendError(res, 400, 'bad-cursor', 'order=volume 的 cursor 必须是 offset 非负整数。');
        return true;
      }
      page = symbols.slice(start, start + limit);
      nextCursor = start + page.length < symbols.length ? String(start + page.length) : null;
    }
    sendJson(res, 200, {
      ...envelopeOf(deps, file.revision),
      symbols: page,
      nextCursor,
      total: symbols.length,
      order,
    });
    return true;
  }

  if (route === '/lake/missing-checks' && (method === 'GET' || method === 'HEAD')) {
    const query = queryOf(req.url);
    const market = marketRefOf(query);
    if (market === undefined) {
      sendError(res, 400, 'bad-request', '需要 venue 与 marketType。');
      return true;
    }
    const rawSymbol = query.get('symbol');
    const symbol = rawSymbol === null || rawSymbol === '' ? null : lakeSymbolOf(rawSymbol);
    const kind = query.get('kind');
    if (kind !== null && kind !== '' && !(DATA_KINDS as readonly string[]).includes(kind)) {
      sendError(res, 400, 'bad-request', `未知 kind "${kind}"。`);
      return true;
    }
    const verified = query.get('verified');
    if (verified !== null && verified !== '' && verified !== 'true' && verified !== 'false') {
      sendError(res, 400, 'bad-request', 'verified 只能是 true / false。');
      return true;
    }
    const rows = await readChecks(deps.root, market);
    const checks = rows.filter((row) => (symbol === null || row.symbol === symbol)
      && (kind === null || kind === '' || row.kind === kind)
      && (verified === null || verified === '' || row.verified === (verified === 'true')))
      .map((row) => ({ ...row, symbol: wireSymbolOf(row.symbol) }));
    sendJson(res, 200, { ...csvEnvelopeOf(deps), checks });
    return true;
  }

  if (route === '/lake/missing-checks' && method === 'POST') {
    if (readOnlyGuard(deps, res)) return true;
    const body = await bodyOf(req, res);
    if (body === undefined) return true;
    const row = checkRowOf(body);
    if (row === undefined) {
      sendError(
        res,
        400,
        'bad-check',
        '缺口核对行不合法：需要 venue/marketType/symbol/kind/timeframe/from/to/verified（时间用 epoch 毫秒，from ≤ to）。',
      );
      return true;
    }
    const stored = { ...row, symbol: lakeSymbolOf(row.symbol) };
    try {
      await upsertCheck(deps.root, stored);
    } catch (error) {
      // 校验已在上面的形状检查里做过；走到这里说明字段在落盘前被拒（如含换行）——
      // 那仍然是「你给的这一行不合法」，不是 500。
      sendError(res, 400, 'bad-check', messageOf(error));
      return true;
    }
    sendJson(res, 200, { ...csvEnvelopeOf(deps), check: { ...row, seriesPath: seriesPathOf(stored) } });
    return true;
  }

  if (route === '/lake/calendar' && (method === 'GET' || method === 'HEAD')) {
    const market = marketRefOf(queryOf(req.url));
    if (market === undefined) {
      sendError(res, 400, 'bad-request', '需要 venue 与 marketType。');
      return true;
    }
    // 注册日历是缺省，`calendar.csv` 是覆盖：两个都给，读接口才能如实画出「实际生效的那份」。
    const base = deps.market(market.venue, market.marketType)?.calendar;
    const calendar = await readCalendar(deps.root, market, base);
    const rows = await readCalendarRows(deps.root, market);
    sendJson(res, 200, { ...csvEnvelopeOf(deps), calendar, rows });
    return true;
  }

  if (route === '/lake/calendar' && method === 'PUT') {
    if (readOnlyGuard(deps, res)) return true;
    const body = await bodyOf(req, res);
    if (body === undefined) return true;
    const raw = body['rows'];
    if (!Array.isArray(raw)) {
      sendError(res, 400, 'bad-calendar', '需要 rows 数组。');
      return true;
    }
    // 空表是合法的「清空」：rows 里没有行可以回推市场，所以凭证必须写在 body 上。
    if (raw.length === 0) {
      const venue = body['venue'];
      const marketType = body['marketType'];
      if (typeof venue !== 'string' || typeof marketType !== 'string'
        || !isPortableSegment(venue) || !isPortableSegment(marketType)) {
        sendError(res, 400, 'bad-calendar', '清空日历需要在 body 里给 venue 与 marketType（空 rows 没有行可回推市场）。');
        return true;
      }
      const market: MarketRef = { venue, marketType };
      try {
        await writeCalendar(deps.root, market, []);
      } catch (error) {
        sendError(res, 400, 'bad-calendar', messageOf(error));
        return true;
      }
      const base = deps.market(market.venue, market.marketType)?.calendar;
      sendJson(res, 200, {
        ...csvEnvelopeOf(deps),
        calendars: [{ ...market, calendar: await readCalendar(deps.root, market, base), rows: [] }],
      });
      return true;
    }
    const rows: CalendarRow[] = [];
    for (const value of raw) {
      const row = calendarRowOf(value);
      if (row === undefined) {
        sendError(
          res,
          400,
          'bad-calendar',
          '日历行不合法：需要 venue/marketType/date/isOpen（openTime/closeTime 成对、收盘晚于开盘、时区要真实存在、字段不能含换行）。',
        );
        return true;
      }
      rows.push(row);
    }
    // 一行自带 venue/marketType，所以一次 PUT 可以整表替换多个市场；按市场各写一份文件。
    const groups = new Map<string, { market: MarketRef; rows: CalendarRow[] }>();
    for (const row of rows) {
      const key = marketKeyOf(row.venue, row.marketType);
      const group = groups.get(key) ?? { market: { venue: row.venue, marketType: row.marketType }, rows: [] };
      group.rows.push(row);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      const conflict = validateCalendarFile(group.rows);
      if (conflict !== undefined) {
        sendError(res, 400, 'bad-calendar', conflict);
        return true;
      }
    }
    const calendars: unknown[] = [];
    for (const group of groups.values()) {
      try {
        await writeCalendar(deps.root, group.market, group.rows);
      } catch (error) {
        sendError(res, 400, 'bad-calendar', messageOf(error));
        return true;
      }
      const base = deps.market(group.market.venue, group.market.marketType)?.calendar;
      calendars.push({
        ...group.market,
        calendar: await readCalendar(deps.root, group.market, base),
        rows: await readCalendarRows(deps.root, group.market),
      });
    }
    sendJson(res, 200, { ...csvEnvelopeOf(deps), calendars });
    return true;
  }

  if (route === '/lake/storage' && (method === 'GET' || method === 'HEAD')) {
    const file = await deps.intents.read();
    const snapshot = await storageSnapshot({
      root: deps.root, cache: deps.cache, now: deps.now, knownSeries: knownSeriesOf(file.intents, deps),
    });
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), ...snapshot });
    return true;
  }

  /*
   * ── 旧同步路径的兼容面（Task 15） ────────────────────────────────────────
   *
   * `subscriptions.json` / 持久回填队列 / syncer 的内存暂停都已下线。这里保留旧 URL
   * 只为让旧调用方拿到**可诊断的答案**：
   *  - GET  /subscriptions：列出 follow Intent（旧文件的读者要的就是「在追什么」）；
   *  - PUT  /subscriptions：410 —— 写订阅文件已经没有消费者，静默 200 才是骗人；
   *  - POST /backfill：兼容别名，折成 `latest` Intent（旧 body 的 to 由调度器接管）；
   *  - cancel/pause/resume：410，指向 Intent 级 / 标的级接口。
   */

  if (route === '/lake/subscriptions' && (method === 'GET' || method === 'HEAD')) {
    const file = await deps.intents.read();
    const now = deps.now();
    const follows = file.intents.filter((intent) => intent.target.kind === 'follow');
    const intents = await viewsOf(deps, follows, now);
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), intents });
    return true;
  }

  if (route === '/lake/subscriptions' && method === 'PUT') {
    if (readOnlyGuard(deps, res)) return true;
    const raw = await readBody(req, BODY_LIMIT);
    if (raw === undefined) { sendError(res, 413, 'payload-too-large', '请求体超过 256 KB。'); return true; }
    sendError(
      res,
      410,
      'subscriptions-retired',
      '订阅文件已下线。请用 POST /lake/subscriptions 建 follow Intent。',
    );
    return true;
  }

  if (route === '/lake/backfill' && method === 'POST') {
    if (readOnlyGuard(deps, res)) return true;
    const raw = await readBody(req, BODY_LIMIT);
    if (raw === undefined) { sendError(res, 413, 'payload-too-large', '请求体超过 256 KB。'); return true; }
    const body = jsonOf(raw);
    const requested = body?.['series'];
    const from = integerOf(body?.['from']);
    if (!Array.isArray(requested) || requested.length === 0 || requested.length > 100) {
      sendError(res, 400, 'bad-request', '需要 {series(1-100), from}。');
      return true;
    }
    if (from === undefined) {
      sendError(res, 400, 'bad-request', 'from 必须是整数毫秒。');
      return true;
    }
    const now = deps.now();
    if (from > now) {
      sendError(res, 400, 'bad-request', 'from 不能晚于现在。');
      return true;
    }
    // 旧 body 的 to 是「补到哪儿」；latest 的终点由调度器按市场日历算，所以只留 from。
    const groups = new Map<string, { venue: string; marketType: string; symbols: Set<string>; kinds: Set<DataKind>; tfs: Set<Timeframe> }>();
    for (const value of requested) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        sendError(res, 400, 'bad-request', 'series 必须是结构化标的数组。');
        return true;
      }
      const row = value as Record<string, unknown>;
      const textOf = (name: string): string => typeof row[name] === 'string' ? row[name].trim() : '';
      let key: SeriesKey;
      try {
        key = seriesKeyOfParts({
          venue: textOf('venue'),
          marketType: textOf('marketType'),
          symbol: textOf('symbol'),
          kind: textOf('kind') as DataKind,
          tf: textOf('tf') as Timeframe,
        });
      } catch (error) {
        sendError(res, 400, 'bad-series', messageOf(error));
        return true;
      }
      const groupId = marketKeyOf(key.venue, key.marketType);
      const group = groups.get(groupId) ?? {
        venue: key.venue,
        marketType: key.marketType,
        symbols: new Set<string>(),
        kinds: new Set<DataKind>(),
        tfs: new Set<Timeframe>(),
      };
      group.symbols.add(key.symbol);
      group.kinds.add(key.kind);
      group.tfs.add(key.tf);
      groups.set(groupId, group);
    }
    const created: string[] = [];
    let revision = 0;
    for (const group of groups.values()) {
      try {
        const result = await deps.intents.create({
          venue: group.venue,
          marketType: group.marketType,
          target: { kind: 'latest', from },
          // 旧 body 枚举的是精确序列，所以这里是一次性快照（frozen）。
          selector: { kind: 'list', symbols: [...group.symbols], frozen: true, resolvedAt: now },
          kinds: [...group.kinds],
          tfs: [...group.tfs],
        }, now);
        created.push(result.intent.id);
        revision = result.revision;
      } catch (error) {
        sendError(res, 400, 'bad-intent', messageOf(error));
        return true;
      }
    }
    sendJson(res, 202, { ...envelopeOf(deps, revision), intentId: created[0], intentIds: created });
    return true;
  }

  if (route === '/lake/backfill/cancel' && method === 'POST') {
    if (readOnlyGuard(deps, res)) return true;
    await readBody(req, BODY_LIMIT);
    sendError(res, 410, 'backfill-retired', '持久回填队列已下线。取消一条任务请用 DELETE /lake/intents/:id。');
    return true;
  }

  if ((route === '/lake/pause' || route === '/lake/resume') && method === 'POST') {
    if (readOnlyGuard(deps, res)) return true;
    await readBody(req, BODY_LIMIT);
    sendError(
      res,
      410,
      'pause-retired',
      'venue 级暂停已下线。请用 POST /lake/intents/:id/pause 或 POST /lake/symbols/:venue/:marketType/:symbol/pause。',
    );
    return true;
  }

  if (route === '/lake/rebuild-cache' && method === 'POST') {
    if (readOnlyGuard(deps, res)) return true;
    await deps.rebuildCache();
    sendJson(res, 202, { ok: true });
    return true;
  }

  /**
   * 补索引：给了 `seriesId` 只索引一条；没给就同步跑一批（上限 `REINDEX_BATCH`）。
   *
   * v1 没有队列（spec 的「后台分片推进」需要它），所以无参模式是**有界同步**的：
   * 一次请求最多走 `REINDEX_BATCH` 条，响应里如实回报 `done` / `remaining`，
   * 调用方重复调用即可推进。不假装已经排进后台。
   */
  if (route === '/lake/reindex' && method === 'POST') {
    if (readOnlyGuard(deps, res)) return true;
    const query = queryOf(req.url);
    const textOf = (name: string): string | undefined => {
      const raw = query.get(name)?.trim() ?? '';
      return raw === '' ? undefined : raw;
    };
    const venue = textOf('venue');
    const marketType = textOf('marketType');
    const symbol = textOf('symbol');
    const kind = textOf('kind');
    const tf = textOf('tf');
    const fields = [venue, marketType, symbol, kind, tf];
    const given = fields.filter((one) => one !== undefined).length;
    if (given !== 0 && given !== fields.length) {
      sendError(res, 400, 'bad-request', '需要 venue/marketType/symbol/kind/tf 全套，或都不给。');
      return true;
    }
    if (given === fields.length) {
      let key: SeriesKey;
      try {
        key = seriesKeyOfParts({
          venue: venue!,
          marketType: marketType!,
          symbol: lakeSymbolOf(symbol!),
          kind: kind as DataKind,
          tf: tf as Timeframe,
        });
      } catch (error) {
        sendError(res, 400, 'bad-series-id', messageOf(error));
        return true;
      }
      const result = await indexSeries({ root: deps.root, cache: deps.cache, warn: deps.warn }, key);
      const file = await deps.intents.read();
      // 只有「读全 + 没有 unknown」才算这条序列补完了；读不出的 part 仍是未知，
      // 不能拿 `reindexed: 1` 骗调用方（下次还会再试同一段）。
      const complete = result.complete && result.unknown.length === 0;
      sendJson(res, 200, {
        ...envelopeOf(deps, file.revision),
        reindexed: complete ? 1 : 0,
        done: complete,
        remaining: complete ? 0 : 1,
        failed: 0,
        unknown: result.unknown,
        complete: result.complete,
      });
      return true;
    }
    const batch = await reindexBatch(deps);
    const file = await deps.intents.read();
    sendJson(res, 202, { ...envelopeOf(deps, file.revision), ...batch });
    return true;
  }

  if (route === '/lake/compact' && method === 'POST') {
    if (readOnlyGuard(deps, res)) return true;
    const result = await sweepCompaction({
      root: deps.root,
      cache: deps.cache,
      warn: deps.warn,
      now: deps.now,
      force: true,
    });
    const file = await deps.intents.read();
    // 已经有一轮在跑：`{0,0}` 不是「无事可做」，回 409 说清，别让调用方以为刚压完。
    if (result.busy) {
      sendError(res, 409, 'compact-busy', '这个湖已经有一轮压实/合并正在跑，本次没有执行。');
      return true;
    }
    sendJson(res, 200, {
      ...envelopeOf(deps, file.revision),
      compacted: result.compacted,
      merged: result.merged,
    });
    return true;
  }

  // ── 三个业务入口：静态下载 / 追最新 / 订阅 ────────────────────────────────
  if (route === '/lake/downloads/static' && method === 'POST') {
    await handleCreate(req, res, 'static', deps);
    return true;
  }
  if (route === '/lake/downloads/latest' && method === 'POST') {
    await handleCreate(req, res, 'latest', deps);
    return true;
  }
  // follow 走 POST /subscriptions；GET 列 Intent，PUT 已下线（410）。
  if (route === '/lake/subscriptions' && method === 'POST') {
    await handleCreate(req, res, 'follow', deps);
    return true;
  }

  // ── Intent 读接口 ──────────────────────────────────────────────────────
  if (route === '/lake/installations' && (method === 'GET' || method === 'HEAD')) {
    const file = await deps.intents.read();
    const now = deps.now();
    const settlements = await readSettlements(deps.root).catch(() => undefined);
    const settled = new Set(settlements === undefined ? [] : Object.keys(settlements.items));
    /*
     * 首屏读模型落到 SQLite 的 meta：小 JSON 不再每次从 intents 文件重新投影；
     * 仍按 intents.revision + 短 TTL 失效，写操作后最迟 2s 看到新状态。
     */
    const cached = deps.cache.meta('installations:v1');
    if (cached !== undefined) {
      try {
        const parsed = JSON.parse(cached) as { readonly at?: unknown; readonly rows?: unknown };
        if (typeof parsed.at === 'number' && now - parsed.at < 2_000 && Array.isArray(parsed.rows)) {
          sendJson(res, 200, { ...envelopeOf(deps, file.revision), installations: parsed.rows });
          return true;
        }
      } catch {
        // 坏缓存按没有处理，下一次写回。
      }
    }
    const implementations = new Map(deps.registry.list().map((driver) => [driver.id, driver.implementation] as const));
    const installations = listInstallations(deps, file, settled, now, (venue) => implementations.get(venue), deps.paperExecutorOf);
    deps.cache.setMeta('installations:v1', JSON.stringify({ at: now, rows: installations }));
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), installations });
    return true;
  }
  if (route === '/lake/intents' && (method === 'GET' || method === 'HEAD')) {
    const file = await deps.intents.read();
    const now = deps.now();
    /*
     * `?view=brief`：只回 Intent 本身与轻量状态（不展开每条序列的覆盖）。完整视图对
     * 「一个 1376 标的全史任务」要读上千条序列，列表页/agent 只是想看有哪些任务时
     * 没必要付这个代价；逐序列覆盖按 id 走 `/series`，完整投影按 id 走默认路径。
     */
    if (queryOf(req.url).get('view') === 'brief') {
      const briefs = await briefViewsOf(deps, file.intents, now);
      sendJson(res, 200, { ...envelopeOf(deps, file.revision), intents: briefs });
      return true;
    }
    const cached = intentsViewCache.get(deps.root);
    const hit = cached !== undefined
      && cached.revision === file.revision
      && now - cached.at < INTENTS_VIEW_CACHE_MS;
    const intents = hit ? cached.views : await viewsOf(deps, file.intents, now);
    // 只在真正重算时更新时间：如果每次命中都刷新 at，缓存就永远不会过期。
    if (!hit) intentsViewCache.set(deps.root, { revision: file.revision, at: now, views: intents });
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), intents });
    return true;
  }
  const intentRead = /^\/lake\/intents\/([^/]+)$/.exec(route);
  if (intentRead !== null && (method === 'GET' || method === 'HEAD')) {
    const id = safeDecode(intentRead[1]!);
    const file = await deps.intents.read();
    const intent = file.intents.find((candidate) => candidate.id === id);
    if (intent === undefined) {
      sendError(res, 404, 'not-found', `Intent 不存在：${id}`);
      return true;
    }
    const now = deps.now();
    if (queryOf(req.url).get('view') === 'brief') {
      const [view] = await briefViewsOf(deps, [intent], now);
      sendJson(res, 200, { ...envelopeOf(deps, file.revision), intent: view });
      return true;
    }
    const views = await viewsOf(deps, [intent], now);
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), intent: views[0] });
    return true;
  }
  /*
   * 单条 Intent 的**粗进度**：只读缓存水位，不展开覆盖段。
   *
   * 完整 Intent 视图要逐条序列 `resolveCoverage`；全市场 Intent 上万条序列时实测
   * 十几秒，下载页每 2 秒轮询一次会把 host 钉在投影上。进度条只回答「走到哪」，
   * 终态仍以 completion / settlement 事实为准。
   */
  const intentProgressRead = /^\/lake\/intents\/([^/]+)\/progress$/.exec(route);
  if (intentProgressRead !== null && (method === 'GET' || method === 'HEAD')) {
    const id = safeDecode(intentProgressRead[1]!);
    const file = await deps.intents.read();
    const intent = file.intents.find((candidate) => candidate.id === id);
    if (intent === undefined) {
      sendError(res, 404, 'not-found', `Intent 不存在：${id}`);
      return true;
    }
    const now = deps.now();
    const [suppressions, completions, attempts] = await Promise.all([
      deps.suppressions.read(),
      deps.completions.read(),
      deps.attempts.read(),
    ]);
    const settlements = await readSettlements(deps.root).catch((error: unknown) => {
      deps.warn(`[lake] 结算文件读不出来，按没有结算处理：${messageOf(error)}`);
      return undefined;
    });
    const market = deps.market(intent.venue, intent.marketType);
    const completion = completionOf(completions, intent.id);
    const settlement = settlements !== undefined && Object.hasOwn(settlements.items, intent.id)
      ? settlements.items[intent.id]
      : undefined;
    const paused = suppressions.items.some(
      (item) => item.scope.kind === 'intent' && (item.scope as { readonly intentId: string }).intentId === intent.id,
    );
    const attemptsPerMinute = attempts.filter((event) =>
      event.type === 'attempt'
      && event.intentId === intent.id
      && event.at > now - 60_000
      && event.at <= now).length;
    const lastAttempt = lastAttemptOf(attempts, intent.id);
    const resolver: SeriesResolverDeps = {
      root: deps.root,
      cache: deps.cache,
      warn: deps.warn,
      market: (venue, marketType) => deps.market(venue, marketType),
      resolveSeries: (request) => deps.resolveSeries(request),
      completions: { read: async () => completions },
      now: deps.now,
    };
    let progress = market === undefined
      ? { seriesTotal: 0, seriesDone: 0, coveragePct: 0 }
      : await intentProgressOf(resolver, intent, market, completion, now);

    let state: IntentState;
    let reason: BlockedReason | undefined;
    if (paused) state = 'paused';
    else if (market === undefined) {
      state = 'blocked';
      reason = 'venue-unavailable';
    } else if (impossibleForMarket(intent, market)) {
      state = 'blocked';
      reason = 'unsupported';
      // 被裁掉的组合也算进请求全集（与 `projectIntent` 的分母同口径）。
      const symbols = await deps.intentSymbols(intent);
      progress = { seriesTotal: symbols.length * intent.kinds.length * intent.tfs.length, seriesDone: 0, coveragePct: 0 };
    } else if (completion !== undefined || settlement?.status === 'done') state = 'done';
    /*
     * 与 `projectIntent` 的 `allDone` 对齐：range 的覆盖已经完整时，即使结算还没写
     * （终点落在未收盘的 bar 上，或刚好在结算前一拍），任务卡是 done，进度接口也
     * 必须是 done —— 两处口径不一致会让轮询方永远等下去（e2e 实测）。
     */
    else if (intent.target.kind !== 'follow'
      && progress.seriesTotal > 0
      && progress.seriesDone === progress.seriesTotal) state = 'done';
    else if (intent.target.kind === 'follow') {
      state = attemptsPerMinute > 0 || progress.coveragePct < 100 ? 'running' : 'live';
    } else state = attemptsPerMinute > 0 ? 'running' : 'queued';

    const detail = settlement?.detail ?? lastAttempt?.message;
    sendJson(res, 200, {
      ...envelopeOf(deps, file.revision),
      progress: {
        id: intent.id,
        state,
        ...(reason === undefined ? {} : { reason }),
        ...progress,
        attemptsPerMinute,
        ...(settlement?.finishedAt === undefined ? {} : { finishedAt: settlement.finishedAt }),
        ...(detail === undefined ? {} : { detail }),
        ...(lastAttempt === undefined ? {} : { lastAttempt }),
      },
    });
    return true;
  }
  if (route === '/lake/suppressions' && (method === 'GET' || method === 'HEAD')) {
    const [file, suppressions] = await Promise.all([deps.intents.read(), deps.suppressions.read()]);
    const active = withoutOrphans(file.intents, suppressions, { version: 1, items: {} });
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), suppressions: active.suppressions.items });
    return true;
  }

  // ── Intent 控制：暂停 / 恢复 / 重试 / 延长 / 删除 ────────────────────────
  const intentAction = /^\/lake\/intents\/([^/]+)\/(pause|resume|retry|extend)$/.exec(route);
  if (intentAction !== null && method === 'POST') {
    if (readOnlyGuard(deps, res)) return true;
    const id = safeDecode(intentAction[1]!);
    const action = intentAction[2]!;
    // 先把请求体读完再碰盘：流是按到达顺序投递的，越过 await 再挂监听会丢字节。
    let body: Record<string, unknown> = {};
    if (action === 'extend') {
      const raw = await readBody(req, BODY_LIMIT);
      if (raw === undefined) { sendError(res, 413, 'payload-too-large', '请求体超过 256 KB。'); return true; }
      const parsed = raw.trim() === '' ? {} : jsonOf(raw);
      if (parsed === undefined) { sendError(res, 400, 'bad-json', '请求体不是 JSON 对象。'); return true; }
      body = parsed;
    }
    const file = await deps.intents.read();
    const intent = file.intents.find((candidate) => candidate.id === id);
    if (intent === undefined) {
      sendError(res, 404, 'not-found', `Intent 不存在：${id}`);
      return true;
    }
    const now = deps.now();
    const wantsBrief = queryOf(req.url).get('view') === 'brief';

    if (action === 'pause' || action === 'resume') {
      await deps.suppressions.set({ kind: 'intent', intentId: id }, action === 'pause', now);
      const after = await deps.intents.read();
      if (wantsBrief) {
        await replyBrief(res, deps, after.revision, intent, now);
        return true;
      }
      const views = await viewsOf(deps, [intent], now);
      sendJson(res, 200, { ...envelopeOf(deps, after.revision), intent: views[0] });
      return true;
    }
    if (action === 'retry') {
      await deps.attempts.retry(id, now);
      const after = await deps.intents.read();
      if (wantsBrief) {
        await replyBrief(res, deps, after.revision, intent, now);
        return true;
      }
      const views = await viewsOf(deps, [intent], now);
      sendJson(res, 200, { ...envelopeOf(deps, after.revision), intent: views[0] });
      return true;
    }

    // extend：同一 venue/marketType/selector，换一个更远的目标；旧 Intent 暂停。

    const target = intent.target;
    let nextTarget: Target;
    if (target.kind === 'range') {
      const to = integerOf(body['to']);
      if (to === undefined) {
        sendError(res, 400, 'bad-target', 'extend 静态 Intent 必须带新的整数毫秒 to。');
        return true;
      }
      if (to <= target.to) {
        sendError(res, 400, 'bad-target', 'extend 的新 to 必须晚于原 Intent 的 to。');
        return true;
      }
      if (to > now) {
        sendError(res, 400, 'bad-target', 'static 下载的 to 不能晚于现在（要追最新请新建 latest/subscriptions）。');
        return true;
      }
      nextTarget = { kind: 'range', from: target.from, to };
    } else {
      if (body['to'] !== undefined) {
        sendError(res, 400, 'bad-target', `${target.kind} 没有可延长的 to（终点由调度器算）。`);
        return true;
      }
      nextTarget = target.kind === 'latest'
        ? { kind: 'latest', from: target.from }
        : { kind: 'follow', from: target.from };
    }
    const kinds = body['kinds'] === undefined ? intent.kinds : kindsOf(body['kinds']);
    if (kinds === undefined) {
      sendError(res, 400, 'bad-request', 'kinds 必须是非空的已知行情族数组。');
      return true;
    }
    const tfs = body['tfs'] === undefined ? intent.tfs : tfsOf(body['tfs']);
    if (tfs === undefined) {
      sendError(res, 400, 'bad-request', 'tfs 必须是非空的已知周期数组。');
      return true;
    }
    if (target.kind !== 'range'
      && sameSet(kinds, intent.kinds)
      && sameSet(tfs, intent.tfs)) {
      sendError(res, 400, 'bad-target', `${target.kind} 的 extend 必须改 kinds 或 tfs；终点由调度器算，不能延长。`);
      return true;
    }
    let created: { intent: Intent; revision: number };
    try {
      created = await deps.intents.create({
        venue: intent.venue,
        marketType: intent.marketType,
        target: nextTarget,
        // selector 原样继承：extend 不重新解析 follow 的 all/rank，快照仍归调度器刷新。
        selector: { ...intent.selector, symbols: [...intent.selector.symbols] },
        kinds,
        tfs,
      }, now);
    } catch (error) {
      sendError(res, 400, 'bad-intent', messageOf(error));
      return true;
    }
    await deps.suppressions.set({ kind: 'intent', intentId: id }, true, now);
    if (wantsBrief) await replyBrief(res, deps, created.revision, created.intent, now, 202);
    else await replyIntent(res, deps, created.revision, created.intent, now);
    return true;
  }

  if (intentRead !== null && method === 'DELETE') {
    if (readOnlyGuard(deps, res)) return true;
    const id = safeDecode(intentRead[1]!);
    const removed = await deps.intents.remove(id);
    if (!removed.removed) {
      sendError(res, 404, 'not-found', `Intent 不存在：${id}`);
      return true;
    }
    // 先删命令再清事实：中途失败最坏是留下几条孤儿事实，不会让一条已删的 Intent 复活。
    await deps.suppressions.removeIntent(id);
    await deps.completions.remove(id);
    /*
     * 结算也是事实：不删就是一条永远指向已删 Intent 的孤儿记录（删除后不能复活）。
     * 但清理它不该让一次**已经成功**的删除返回失败：Intent 已经不在，坏文件只该告警；
     * 这条孤儿结算等文件修好后另行清理。
     */
    try {
      await removeSettlement(deps.root, id);
    } catch (error) {
      deps.warn(`[lake] 删除 Intent ${id} 后清理结算失败：${messageOf(error)}`);
    }
    sendJson(res, 200, { ...envelopeOf(deps, removed.revision), removed: true });
    return true;
  }

  // ── 标的级暂停 / 恢复（跨 Intent） ─────────────────────────────────────
  const symbolAction = /^\/lake\/symbols\/([^/]+)\/([^/]+)\/([^/]+)\/(pause|resume)$/.exec(route);
  if (symbolAction !== null && method === 'POST') {
    if (readOnlyGuard(deps, res)) return true;
    const venue = safeDecode(symbolAction[1]!);
    const marketType = safeDecode(symbolAction[2]!);
    // 路径上是原始写法（URL 编码过），Suppression 与 Intent 一样按湖内写法对齐。
    const symbol = lakeSymbolOf(safeDecode(symbolAction[3]!));
    const paused = symbolAction[4] === 'pause';
    const now = deps.now();
    await deps.suppressions.set({ kind: 'symbol', venue, marketType, symbol }, paused, now);
    const file = await deps.intents.read();
    sendJson(res, 200, { ...envelopeOf(deps, file.revision), paused });
    return true;
  }

  return false;
}
