/**
 * 行情湖下载管理的浏览器侧 HTTP 客户端。
 *
 * 与 `trading-api.ts` 同一条纪律：会话头在**调用时**读（`withSessionHeader`），响应先证
 * 形状再交给界面，非 2xx 读 `{code,message}` 折成一句可读的 Error。这里不 import host 的
 * 任何模块——wire 类型在客户端重述一遍，host 改字段时由类型检查/形状检查在调用点暴露。
 *
 * ### 只读实例
 *
 * 写入口在只读实例上回 `409 lake-read-only`。错误对象是 {@link DownloadsRequestError}，
 * 带 `status` 与 `code`，`readOnly` 直接回答「这是不是只读拒绝」；界面不能把它当成
 * 「操作成功」或普通网络失败。
 *
 * ### 信封
 *
 * 除旧的 `GET/PUT /lake/subscriptions`（PUT 现回 410、GET 返回 follow Intent 列表）外，
 * `/lake/*` 的响应都带
 * `{readOnly, writerPid, revision, generatedAt}`。所有读方法与写方法的返回值都带
 * `readOnly`/`revision`，页面据此禁用写按钮、判断自己的快照是否过期。
 * 唯一的例外是 `listSuppressions()`：它按 brief 的接口返回裸数组，readOnly 要从
 * `listIntents()` 取（暂停列表本身不携带版本语义，页面总是先读 Intent 再读暂停）。
 *
 * ### 缺失核对与交易日历
 *
 * `GET/POST /lake/missing-checks`、`GET/PUT /lake/calendar` 是 spec §7.4 的路由，
 * host 侧（Task 14）已经实现，形状以这里的 restate 为准；host 若改字段，类型检查与
 * 形状检查会在调用点暴露。
 *
 * @module dsh-invest/client/downloads-api
 */

import { withSessionHeader } from './session.ts';
import type { FetchInitLike, FetchLike } from './shell.ts';
import { errorCodeOf, errorMessageOf, jsonOf } from './wire.ts';
import { lakeTimeframeOf, type Timeframe } from '../shared/lake/driver.ts';

/** 行情族（与 host 的 `DATA_KINDS` 同集合；客户端重述，不 import host）。 */
export const DATA_KINDS = ['trade', 'markPrice', 'indexPrice', 'premiumIndex'] as const;
/** 行情族。 */
export type DataKind = (typeof DATA_KINDS)[number];

export type { Timeframe };

/** 覆盖段状态（优先级见 spec §4.3）。 */
export type CoverageStatus = 'covered' | 'missing' | 'verified-empty' | 'closed' | 'unknown';

/** Intent 的投影状态。 */
export type IntentState = 'queued' | 'running' | 'paused' | 'blocked' | 'failed' | 'done' | 'live';

/** `blocked` 的原因。 */
export type BlockedReason = 'venue-unavailable' | 'indexing' | 'unsupported';

/** 市场同步状态。 */
export type SyncState = 'idle' | 'backfilling' | 'live' | 'paused' | 'error';

/** 标的清单的实际排序（host 可能降级，所以响应里回报实际生效的那个）。 */
export type SymbolOrder = 'symbol' | 'volume';

/** 标的解析方式（与 host 的 `SelectorInput` 对齐）。 */
export type SelectorInput =
  | { readonly kind: 'list'; readonly symbols: readonly string[] }
  | { readonly kind: 'all' }
  | { readonly kind: 'rank'; readonly rank: number; readonly order?: SymbolOrder };

/** 下载目标。`to` 只有 `range` 有；latest/follow 的终点由调度器算。 */
export type DownloadTarget =
  | { readonly kind: 'range'; readonly from: number; readonly to: number }
  | { readonly kind: 'latest'; readonly from: number }
  | { readonly kind: 'follow'; readonly from: number };

/** 落盘后的 selector 快照（`symbols`/`frozen` 由 host 补）。 */
export interface SelectorView {
  readonly kind: 'list' | 'all' | 'rank';
  readonly symbols: readonly string[];
  readonly rank?: number;
  readonly frozen: boolean;
  readonly resolvedAt?: number;
}

/** 一条覆盖段（两端闭）。 */
export interface CoverageSegmentView {
  readonly from: number;
  readonly to: number;
  readonly status: CoverageStatus;
  readonly reason?: string;
}

/** 一条「谁要这条序列」的引用；`to: null` 表示开放终点。 */
export interface SeriesWantView {
  readonly intentId: string;
  readonly from: number;
  readonly to: number | null;
  readonly target: DownloadTarget['kind'];
}

/** 一条序列的五段身份；发请求只带它，不带拼接后的 seriesId。 */
export interface SeriesKeyQuery {
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
  readonly kind: DataKind;
  readonly tf: Timeframe;
}

/**
 * 一条序列的 wire 视图：每个 `(symbol, kind, tf)` 一行。
 *
 * `blockedBy` 是**按 Intent** 的清单（这条序列在哪些 Intent 的目标窗口上已被挡死）；
 * 缺失与 `[]` 同义。
 */
export interface SeriesView {
  readonly seriesId: string;
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
  readonly kind: DataKind;
  readonly tf: Timeframe;
  readonly firstTs?: number;
  readonly lastTs?: number;
  readonly parts: number;
  readonly tailRows: number;
  readonly bytes: number;
  readonly segments: readonly CoverageSegmentView[];
  readonly wantedBy: readonly SeriesWantView[];
  readonly blockedBy?: readonly string[];
}

/** 一条 Intent 最近一次尝试的摘要；`retry` 事件不是尝试。 */
export interface AttemptSummary {
  readonly at: number;
  readonly outcome: 'bars' | 'empty' | 'error';
  readonly code?: string;
  readonly message?: string;
}

/** 一条 Intent 的 wire 视图。 */
export interface IntentView {
  readonly id: string;
  readonly venue: string;
  readonly marketType: string;
  readonly target: DownloadTarget;
  readonly selector: SelectorView;
  readonly kinds: readonly DataKind[];
  readonly tfs: readonly Timeframe[];
  readonly createdAt: number;
  readonly state: IntentState;
  readonly reason?: BlockedReason;
  readonly degraded: number;
  readonly seriesTotal: number;
  readonly seriesDone: number;
  readonly coveragePct: number;
  readonly resolvedTo?: number;
  /** 生命周期起点（= `createdAt`）。 */
  readonly startedAt: number;
  /** 只来自 settlement；**不**是覆盖率推算的结果。 */
  readonly finishedAt?: number;
  /** settlement.detail 优先，其次最近一次 attempt 的 message。 */
  readonly detail?: string;
  readonly lastAttempt?: AttemptSummary;
  /** host 最近 60 秒 attempts 数；缺省（旧 host）按 0。 */
  readonly attemptsPerMinute?: number;
}

/** 单条 Intent 的粗进度（下载页轮询用；不展开逐序列覆盖）。 */
export interface IntentProgressView {
  readonly id: string;
  readonly state: IntentState;
  readonly reason?: BlockedReason;
  readonly seriesTotal: number;
  readonly seriesDone: number;
  readonly coveragePct: number;
  readonly attemptsPerMinute: number;
  readonly finishedAt?: number;
  readonly detail?: string;
  readonly lastAttempt?: AttemptSummary;
}

/** 暂停的作用域：三种粒度，任意一条命中即暂停。 */
export type SuppressionScopeView =
  | { readonly kind: 'intent'; readonly intentId: string }
  | { readonly kind: 'symbol'; readonly venue: string; readonly marketType: string; readonly symbol: string }
  | { readonly kind: 'series'; readonly seriesId: string };

/** 一条暂停事实。`reason` 是 spec 已有的可选字段，客户端只透传。 */
export interface SuppressionView {
  readonly scope: SuppressionScopeView;
  readonly pausedAt: number;
  readonly reason?: string;
}

/** 一个交易时段。 */
export interface MarketSessionView {
  readonly open: string;
  readonly close: string;
}

/** 市场日历（与 host 归一化后的 `MarketCalendar` 同形）。 */
export interface MarketCalendarView {
  readonly timezone: string;
  readonly sessions: readonly MarketSessionView[];
  readonly holidays: readonly string[];
}

/** `/lake/markets` 的一行：能力 + 名录标的数 + 运行时 health。 */
export interface MarketView {
  readonly venue: string;
  readonly marketType: string;
  readonly label: string;
  readonly symbols: number;
  readonly symbolsIndexed?: boolean;
  readonly kinds: readonly DataKind[];
  readonly timeframes: readonly Timeframe[];
  readonly calendar: MarketCalendarView;
  readonly enabled: boolean;
  readonly health: {
    readonly state: SyncState;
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

/** 存储分解。 */
export interface StorageBytesView {
  readonly parts: number;
  readonly tail: number;
  readonly cache: number;
  readonly meta: number;
  readonly total: number;
}

/** 一个市场的占用。 */
export interface MarketStorageView {
  readonly venue: string;
  readonly marketType: string;
  readonly series: number;
  readonly bytes: { readonly parts: number; readonly tail: number; readonly total: number };
  readonly unknownParts: number;
  readonly unindexedSeries: number;
}

/** 一条待压实候选。 */
export interface CompactionCandidateView {
  readonly seriesId: string;
  readonly tailRows: number;
  readonly tailBytes: number;
  readonly lastCompactedAt: number;
}

/** `/lake/storage` 的数据部分（信封之外的全部字段）。 */
export interface StorageView {
  readonly bytes: StorageBytesView;
  readonly markets: readonly MarketStorageView[];
  readonly compaction: {
    readonly candidates: readonly CompactionCandidateView[];
    readonly count: number;
    readonly tailBytes: number;
  };
  readonly cache: { readonly bytes: number; readonly series: number };
  readonly series: {
    readonly total: number;
    readonly indexed: number;
    readonly unindexed: number;
    readonly unknown: number;
    readonly wanted?: number;
  };
  readonly freeBytes: number | null;
}

/** 一条缺口核对行（spec §7.4 的 CSV 列；wire 用 epoch ms）。 */
export interface MissingCheckView {
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
  readonly kind: DataKind;
  readonly timeframe: Timeframe;
  readonly from: number;
  readonly to: number;
  readonly reasonType?: string;
  readonly reason?: string;
  readonly verified: boolean;
  readonly evidenceUrl?: string;
  readonly seriesPath?: string;
}

/** 一行日历（spec §7.4：`date,isOpen,openTime,closeTime,timezone,note`）。 */
export interface CalendarRow {
  readonly venue: string;
  readonly marketType: string;
  readonly date: string;
  readonly isOpen: boolean;
  readonly openTime?: string;
  readonly closeTime?: string;
  readonly timezone?: string;
  readonly note?: string;
}

/** 建下载意图的入参；`action` 只决定客户端走哪条路径，不进 body。 */
export interface CreateDownloadInput {
  readonly action: 'static' | 'latest' | 'follow';
  /** 幂等键；重放时 host 返回原来那条 Intent。 */
  readonly requestId?: string;
  readonly venue: string;
  readonly marketType: string;
  readonly selector: SelectorInput;
  readonly kinds: readonly DataKind[];
  readonly tfs: readonly Timeframe[];
  readonly from: number;
  /** 只有 `static` 接受；latest/follow 的终点由调度器算。 */
  readonly to?: number;
}

/** 建 Intent 的 202 回执。`intent` 只在响应带完整视图时才有。 */
export interface CreateIntentResult {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly intentId: string;
  readonly intent?: IntentView;
}

/** 一个 venue × marketType 的安装状态（首屏读模型）。 */
export interface InstallationView {
  readonly id: string;
  readonly venue: string;
  readonly marketType: string;
  readonly state: 'installing' | 'installed' | 'incomplete' | 'failed' | 'paused' | 'new';
  readonly coveragePct: number;
  readonly symbolsTotal: number;
  readonly symbolsDone: number;
  readonly seriesTotal: number;
  readonly seriesDone: number;
  readonly bytes: number;
  readonly latestAt?: number;
  readonly intentCount: number;
  readonly paperExecutorId: string;
  readonly updatedAt: number;
}

/** `listInstallations` 的结果。 */
export interface InstallationList {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly installations: readonly InstallationView[];
}

/** `listIntents` 的结果。 */
export interface IntentList {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly intents: readonly IntentView[];
}

/**
 * `listSeries` 的查询参数；缺省字段不进查询串。
 *
 * `intentId` 与 `from`/`to` **互斥**：intentId 模式的窗口由那条 Intent 决定，host 对
 * 同时给两者的请求回 400。客户端在本地就抛出，避免把「另一个问题的答案」画出去。
 */
export interface SeriesQuery {
  readonly intentId?: string;
  readonly venue?: string;
  readonly marketType?: string;
  readonly symbol?: string;
  readonly kind?: DataKind;
  readonly tf?: Timeframe;
  readonly from?: number;
  readonly to?: number;
  readonly cursor?: string;
  /** host 上限 200；缺省由 host 取满一页。 */
  readonly limit?: number;
}

/** 市场级覆盖聚合（矩阵/缺口/总分母一次算完）。 */
export interface MarketCoverageCell {
  readonly kind: DataKind;
  readonly tf: Timeframe;
  readonly done: number;
  readonly total: number;
  readonly bytes: number;
}

/** 市场级缺口的单格。 */
export interface MarketCoverageGap {
  readonly kind: DataKind;
  readonly tf: Timeframe;
  readonly symbols: number;
  readonly segments: number;
  readonly bytes: number;
}


/** `/coverage` / `/index` 共用的返回映射。 */
function marketCoverageViewOf(body: unknown, venue: string, marketType: string): MarketCoverageView {
  const record = body as Record<string, unknown>;
  const overall = typeof record['overall'] === 'object' && record['overall'] !== null ? record['overall'] as Record<string, unknown> : {};
  const cells = Array.isArray(record['cells']) ? record['cells'] as Array<Record<string, unknown>> : [];
  const gaps = Array.isArray(record['gaps']) ? record['gaps'] as Array<Record<string, unknown>> : [];
  return {
    venue: typeof record['venue'] === 'string' ? record['venue'] : venue,
    marketType: typeof record['marketType'] === 'string' ? record['marketType'] : marketType,
    symbols: typeof record['symbols'] === 'number' ? record['symbols'] : 0,
    kinds: Array.isArray(record['kinds']) ? record['kinds'] as DataKind[] : [],
    timeframes: Array.isArray(record['timeframes']) ? record['timeframes'] as Timeframe[] : [],
    overall: {
      done: typeof overall['done'] === 'number' ? overall['done'] : 0,
      total: typeof overall['total'] === 'number' ? overall['total'] : 0,
      pct: typeof overall['pct'] === 'number' ? overall['pct'] : 0,
    },
    cells: cells.map((cell) => ({
      kind: cell['kind'] as DataKind,
      tf: cell['tf'] as Timeframe,
      done: typeof cell['done'] === 'number' ? cell['done'] : 0,
      total: typeof cell['total'] === 'number' ? cell['total'] : 0,
      bytes: typeof cell['bytes'] === 'number' ? cell['bytes'] : 0,
    })),
    gaps: gaps.map((gap) => ({
      kind: gap['kind'] as DataKind,
      tf: gap['tf'] as Timeframe,
      symbols: typeof gap['symbols'] === 'number' ? gap['symbols'] : 0,
      segments: typeof gap['segments'] === 'number' ? gap['segments'] : 0,
      bytes: typeof gap['bytes'] === 'number' ? gap['bytes'] : 0,
    })),
  };
}

/** `getMarketCoverage` 的返回。 */
export interface MarketCoverageView {
  readonly venue: string;
  readonly marketType: string;
  readonly symbols: number;
  readonly kinds: readonly DataKind[];
  readonly timeframes: readonly Timeframe[];
  readonly overall: { readonly done: number; readonly total: number; readonly pct: number };
  readonly cells: readonly MarketCoverageCell[];
  readonly gaps: readonly MarketCoverageGap[];
}

/** `listSeries` 的结果。 */
export interface SeriesList {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly series: readonly SeriesView[];
  readonly nextCursor: string | null;
}

/** `listSymbols` 的查询参数。 */
export interface SymbolsQuery {
  readonly venue: string;
  readonly marketType: string;
  readonly q?: string;
  readonly order?: SymbolOrder;
  readonly limit?: number;
  readonly cursor?: string;
}

/** `listSymbols` 的结果；`order` 是**实际生效**的排序，不是请求的那个。 */
export interface SymbolsPage {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly symbols: readonly string[];
  readonly nextCursor: string | null;
  readonly total: number;
  readonly order: SymbolOrder;
}

/** `listMarkets` 的结果。 */
export interface MarketList {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly markets: readonly MarketView[];
}

/** `getCoverage` 的结果：单条序列（含本 Intent 的 `blockedBy`）。 */
export interface CoverageResult {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly series: SeriesView;
}

/** `getStorage` 的结果。 */
export interface StorageResult {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly storage: StorageView;
}

/** `extendIntent` 的 patch；range 必须给更远的 `to`，latest/follow 必须改 kinds/tfs。 */
export interface ExtendIntentPatch {
  readonly to?: number;
  readonly kinds?: readonly DataKind[];
  readonly tfs?: readonly Timeframe[];
}

/** `deleteIntent` 的结果。 */
export interface RemoveIntentResult {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly removed: boolean;
}

/** 控制类写入口的回执：信封 + host 重投影后的 Intent（页面可直接替换卡片）。 */
export interface IntentResult {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly intent: IntentView;
}

/** `getChecks` 的查询参数。 */
export interface MissingChecksQuery {
  readonly venue?: string;
  readonly marketType?: string;
  readonly symbol?: string;
  readonly kind?: DataKind;
  readonly verified?: boolean;
}

/** `getChecks` 的结果。 */
export interface MissingChecksResult {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly checks: readonly MissingCheckView[];
}

/** `upsertCheck` 的结果：host 归一化后的那一行（若随响应返回）。 */
export interface MissingCheckResult {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly check?: MissingCheckView;
}

/** `getCalendar` 的查询参数。 */
export interface CalendarQuery {
  readonly venue: string;
  readonly marketType: string;
}

/** 日历读写的结果。 */
export interface CalendarResult {
  readonly readOnly: boolean;
  readonly revision: number;
  readonly calendar: MarketCalendarView;
}

/** 行情湖客户端。 */
export interface DownloadsApi {
  listIntents(): Promise<IntentList>;
  /**
   * 单条 Intent 的当前视图。
   *
   * 进度轮询只该读这一条：`listIntents` 会把每条 Intent 的完整 selector 一起带回，
   * 「全部标的」的 Intent 一条就有几千个符号；在补齐缺口时每秒拉整张表，会把一次
   * 下载拖成几十秒的无响应。
   */
  getIntent(intentId: string): Promise<IntentView>;
  /**
   * 单条 Intent 的粗进度：只读缓存水位，全市场 Intent 也在一两秒内返回。
   * 下载页用它轮询；完整视图（错误分类、逐序列缺口）仍由 `getIntent` 回答。
   */
  getIntentProgress(intentId: string): Promise<IntentProgressView>;
  /** 湖根（绝对路径）；下载目标路径由它 + `venue/marketType` 拼出。 */
  getLakeRoot(): Promise<string>;
  listInstallations(): Promise<InstallationList>;
  /** 暂停清单；按 brief 返回裸数组，readOnly 从 `listIntents()` 取。 */
  listSuppressions(): Promise<readonly SuppressionView[]>;
  createStatic(input: CreateDownloadInput): Promise<CreateIntentResult>;
  createLatest(input: CreateDownloadInput): Promise<CreateIntentResult>;
  subscribe(input: CreateDownloadInput): Promise<CreateIntentResult>;
  pauseIntent(intentId: string): Promise<IntentResult>;
  resumeIntent(intentId: string): Promise<IntentResult>;
  retryIntent(intentId: string): Promise<IntentResult>;
  deleteIntent(intentId: string): Promise<RemoveIntentResult>;
  extendIntent(intentId: string, patch: ExtendIntentPatch): Promise<IntentResult>;
  listSeries(query?: SeriesQuery): Promise<SeriesList>;
  /** 市场级覆盖聚合：一次请求拿矩阵/缺口/总分母，避免翻页 series。 */
  getMarketCoverage(venue: string, marketType: string): Promise<MarketCoverageView>;
  /** 按市场范围补索引：用户点「补齐数据」后调用，返回逐段缺口算实的覆盖。 */
  indexMarketCoverage(venue: string, marketType: string): Promise<MarketCoverageView>;
  listMarkets(): Promise<MarketList>;
  listSymbols(query: SymbolsQuery): Promise<SymbolsPage>;
  getCoverage(key: SeriesQuery): Promise<CoverageResult>;
  getStorage(): Promise<StorageResult>;
  getChecks(query?: MissingChecksQuery): Promise<MissingChecksResult>;
  upsertCheck(row: MissingCheckView): Promise<MissingCheckResult>;
  getCalendar(query: CalendarQuery): Promise<CalendarResult>;
  /** 整表替换（host 已实现 `PUT /lake/calendar`）；成功不要求返回 `calendar`。 */
  putCalendar(rows: readonly CalendarRow[]): Promise<void>;
}

/** 构造参数。 */
export interface DownloadsApiOptions {
  /** 单次请求时限。 */
  readonly timeoutMs?: number;
}

/**
 * 行情湖请求失败。`code` 来自 host 的扁平 `{code}` 错误信封，`status` 是 HTTP 状态。
 *
 * 单独成类（而不是像 `trading-api` 那样给 Error 挂属性）是因为只读判断是**写按钮的
 * 禁用条件**：`error.readOnly` 让调用点不必知道 `409`/`lake-read-only` 这组具体值。
 */
export class DownloadsRequestError extends Error {
  readonly code: string | undefined;
  readonly status: number;

  constructor(message: string, options: { readonly code?: string; readonly status: number }) {
    super(message);
    this.name = 'DownloadsRequestError';
    this.code = options.code;
    this.status = options.status;
  }

  /** 这次失败是不是「另一个实例正在写」。 */
  get readOnly(): boolean {
    return this.code === 'lake-read-only';
  }
}

const BASE = '/dsh-invest/lake';
const DEFAULT_TIMEOUT_MS = 10_000;

const COVERAGE_STATUSES: readonly CoverageStatus[] = ['covered', 'missing', 'verified-empty', 'closed', 'unknown'];
const INTENT_STATES: readonly IntentState[] = ['queued', 'running', 'paused', 'blocked', 'failed', 'done', 'live'];
const BLOCKED_REASONS: readonly BlockedReason[] = ['venue-unavailable', 'indexing', 'unsupported'];
const SYNC_STATES: readonly SyncState[] = ['idle', 'backfilling', 'live', 'paused', 'error'];
const SYMBOL_ORDERS: readonly SymbolOrder[] = ['symbol', 'volume'];
const SELECTOR_KINDS = ['list', 'all', 'rank'] as const;
const TARGET_KINDS = ['range', 'latest', 'follow'] as const;
const SUPPRESSION_KINDS = ['intent', 'symbol', 'series'] as const;
const ATTEMPT_OUTCOMES = ['bars', 'empty', 'error'] as const;

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function isTimeframe(value: unknown): value is Timeframe {
  return lakeTimeframeOf(value) !== undefined;
}

function shapeError(what: string): Error {
  return new Error(`行情湖${what}响应形状不符。`);
}

function numbersOf(record: Record<string, unknown> | null, keys: readonly string[]): boolean {
  return record !== null && keys.every((key) => isNumber(record[key]));
}

function stringsOf(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function targetOf(value: unknown): boolean {
  const target = recordOf(value);
  if (target === null || !oneOf(target['kind'], TARGET_KINDS) || !isNumber(target['from'])) return false;
  return target['kind'] === 'range' ? isNumber(target['to']) : target['to'] === undefined;
}

function selectorOf(value: unknown): boolean {
  const selector = recordOf(value);
  if (selector === null || !oneOf(selector['kind'], SELECTOR_KINDS) || !stringsOf(selector['symbols'])) return false;
  return selector['rank'] === undefined || isNumber(selector['rank']);
}

function attemptSummaryOf(value: unknown): boolean {
  const attempt = recordOf(value);
  if (attempt === null || !isNumber(attempt['at']) || !oneOf(attempt['outcome'], ATTEMPT_OUTCOMES)) return false;
  if (attempt['code'] !== undefined && typeof attempt['code'] !== 'string') return false;
  if (attempt['message'] !== undefined && typeof attempt['message'] !== 'string') return false;
  return true;
}

function intentViewOf(value: unknown): IntentView {
  const intent = recordOf(value);
  if (intent === null
    || typeof intent['id'] !== 'string' || intent['id'] === ''
    || typeof intent['venue'] !== 'string' || typeof intent['marketType'] !== 'string'
    || !targetOf(intent['target']) || !selectorOf(intent['selector'])
    || !Array.isArray(intent['kinds']) || !intent['kinds'].every((kind) => oneOf(kind, DATA_KINDS))
    || !Array.isArray(intent['tfs']) || !intent['tfs'].every(isTimeframe)
    || !isNumber(intent['createdAt']) || !isNumber(intent['startedAt'])
    || !oneOf(intent['state'], INTENT_STATES)
    || !isNumber(intent['degraded']) || !isNumber(intent['seriesTotal'])
    || !isNumber(intent['seriesDone']) || !isNumber(intent['coveragePct'])) {
    throw shapeError('意图');
  }
  if (intent['reason'] !== undefined && !oneOf(intent['reason'], BLOCKED_REASONS)) throw shapeError('意图');
  if (intent['attemptsPerMinute'] !== undefined && !isNumber(intent['attemptsPerMinute'])) throw shapeError('意图');
  if (intent['resolvedTo'] !== undefined && !isNumber(intent['resolvedTo'])) throw shapeError('意图');
  if (intent['finishedAt'] !== undefined && !isNumber(intent['finishedAt'])) throw shapeError('意图');
  if (intent['detail'] !== undefined && typeof intent['detail'] !== 'string') throw shapeError('意图');
  if (intent['lastAttempt'] !== undefined && !attemptSummaryOf(intent['lastAttempt'])) throw shapeError('意图');
  return intent as unknown as IntentView;
}

function intentProgressViewOf(value: unknown): IntentProgressView {
  const progress = recordOf(value);
  if (progress === null
    || typeof progress['id'] !== 'string' || progress['id'] === ''
    || !oneOf(progress['state'], INTENT_STATES)
    || !numbersOf(progress, ['seriesTotal', 'seriesDone', 'coveragePct'])
    || !isNumber(progress['attemptsPerMinute'])) {
    throw shapeError('下载进度');
  }
  if (progress['reason'] !== undefined && !oneOf(progress['reason'], BLOCKED_REASONS)) throw shapeError('下载进度');
  if (progress['finishedAt'] !== undefined && !isNumber(progress['finishedAt'])) throw shapeError('下载进度');
  if (progress['detail'] !== undefined && typeof progress['detail'] !== 'string') throw shapeError('下载进度');
  if (progress['lastAttempt'] !== undefined && !attemptSummaryOf(progress['lastAttempt'])) throw shapeError('下载进度');
  return progress as unknown as IntentProgressView;
}

function segmentOf(value: unknown): boolean {
  const segment = recordOf(value);
  return segment !== null
    && isNumber(segment['from']) && isNumber(segment['to'])
    && oneOf(segment['status'], COVERAGE_STATUSES)
    && (segment['reason'] === undefined || typeof segment['reason'] === 'string');
}

function wantOf(value: unknown): boolean {
  const want = recordOf(value);
  return want !== null
    && typeof want['intentId'] === 'string'
    && isNumber(want['from'])
    && (want['to'] === null || isNumber(want['to']))
    && oneOf(want['target'], TARGET_KINDS);
}

function seriesViewOf(value: unknown): SeriesView {
  const row = recordOf(value);
  if (row === null
    || typeof row['seriesId'] !== 'string' || row['seriesId'] === ''
    || typeof row['venue'] !== 'string' || typeof row['marketType'] !== 'string' || typeof row['symbol'] !== 'string'
    || !oneOf(row['kind'], DATA_KINDS) || !isTimeframe(row['tf'])
    || !isNumber(row['parts']) || !isNumber(row['tailRows']) || !isNumber(row['bytes'])
    || !Array.isArray(row['segments']) || !row['segments'].every(segmentOf)
    || !Array.isArray(row['wantedBy']) || !row['wantedBy'].every(wantOf)) {
    throw shapeError('序列');
  }
  if (row['firstTs'] !== undefined && !isNumber(row['firstTs'])) throw shapeError('序列');
  if (row['lastTs'] !== undefined && !isNumber(row['lastTs'])) throw shapeError('序列');
  const blockedBy = row['blockedBy'];
  if (blockedBy !== undefined && !stringsOf(blockedBy)) throw shapeError('序列');
  return row as unknown as SeriesView;
}

function calendarOf(value: unknown, what: string): MarketCalendarView {
  const calendar = recordOf(value);
  if (calendar === null
    || typeof calendar['timezone'] !== 'string'
    || !Array.isArray(calendar['sessions'])
    || !calendar['sessions'].every((session) => {
      const row = recordOf(session);
      return row !== null && typeof row['open'] === 'string' && typeof row['close'] === 'string';
    })
    || !stringsOf(calendar['holidays'])) {
    throw shapeError(what);
  }
  return calendar as unknown as MarketCalendarView;
}

function marketViewOf(value: unknown): MarketView {
  const market = recordOf(value);
  const health = market === null ? null : recordOf(market['health']);
  const rate = health === null ? null : recordOf(health['rate']);
  if (market === null || health === null || rate === null
    || typeof market['venue'] !== 'string' || typeof market['marketType'] !== 'string'
    || typeof market['label'] !== 'string' || !isNumber(market['symbols'])
    || !Array.isArray(market['kinds']) || !market['kinds'].every((kind) => oneOf(kind, DATA_KINDS))
    || !Array.isArray(market['timeframes']) || !market['timeframes'].every(isTimeframe)
    || typeof market['enabled'] !== 'boolean'
    || !oneOf(health['state'], SYNC_STATES)
    || !(health['backoffUntil'] === null || isNumber(health['backoffUntil']))
    || !(health['lastError'] === null || typeof health['lastError'] === 'string')
    || !(health['lastClosedBar'] === null || isNumber(health['lastClosedBar']))
    || !(health['lagMs'] === null || isNumber(health['lagMs']))
    || !isNumber(health['pendingJobs'])
    || !(rate['barsPerMinute'] === null || isNumber(rate['barsPerMinute']))
    || !(rate['requestsPerMinute'] === null || isNumber(rate['requestsPerMinute']))
    || !isNumber(rate['weightPerMinute'])) {
    throw shapeError('市场');
  }
  calendarOf(market['calendar'], '市场');
  return market as unknown as MarketView;
}

function marketStorageOf(value: unknown): boolean {
  const row = recordOf(value);
  const bytes = row === null ? null : recordOf(row['bytes']);
  return row !== null
    && typeof row['venue'] === 'string' && typeof row['marketType'] === 'string'
    && isNumber(row['series']) && numbersOf(bytes, ['parts', 'tail', 'total'])
    && isNumber(row['unknownParts']) && isNumber(row['unindexedSeries']);
}

function candidateOf(value: unknown): boolean {
  const row = recordOf(value);
  return row !== null
    && typeof row['seriesId'] === 'string'
    && isNumber(row['tailRows']) && isNumber(row['tailBytes']) && isNumber(row['lastCompactedAt']);
}

function storageViewOf(body: Record<string, unknown>): StorageView {
  const bytes = recordOf(body['bytes']);
  const compaction = recordOf(body['compaction']);
  const cache = recordOf(body['cache']);
  const series = recordOf(body['series']);
  if (!numbersOf(bytes, ['parts', 'tail', 'cache', 'meta', 'total'])
    || !numbersOf(cache, ['bytes', 'series'])
    || !numbersOf(series, ['total', 'indexed', 'unindexed', 'unknown'])
    || !Array.isArray(body['markets']) || !body['markets'].every(marketStorageOf)
    || compaction === null || !numbersOf(compaction, ['count', 'tailBytes'])
    || !Array.isArray(compaction['candidates']) || !compaction['candidates'].every(candidateOf)
    || !(body['freeBytes'] === null || isNumber(body['freeBytes']))) {
    throw shapeError('存储');
  }
  return body as unknown as StorageView;
}

function suppressionOf(value: unknown): SuppressionView {
  const item = recordOf(value);
  const scope = item === null ? null : recordOf(item['scope']);
  if (item === null || scope === null || !isNumber(item['pausedAt']) || !oneOf(scope['kind'], SUPPRESSION_KINDS)) {
    throw shapeError('暂停记录');
  }
  const valid = scope['kind'] === 'intent'
    ? typeof scope['intentId'] === 'string'
    : scope['kind'] === 'series'
      ? typeof scope['seriesId'] === 'string'
      : typeof scope['venue'] === 'string' && typeof scope['marketType'] === 'string' && typeof scope['symbol'] === 'string';
  if (!valid) throw shapeError('暂停记录');
  if (item['reason'] !== undefined && typeof item['reason'] !== 'string') throw shapeError('暂停记录');
  return item as unknown as SuppressionView;
}

function missingCheckOf(value: unknown): MissingCheckView {
  const row = recordOf(value);
  if (row === null
    || typeof row['venue'] !== 'string' || typeof row['marketType'] !== 'string' || typeof row['symbol'] !== 'string'
    || !oneOf(row['kind'], DATA_KINDS) || !isTimeframe(row['timeframe'])
    || !isNumber(row['from']) || !isNumber(row['to']) || typeof row['verified'] !== 'boolean') {
    throw shapeError('缺口核对');
  }
  for (const key of ['reasonType', 'reason', 'evidenceUrl', 'seriesPath'] as const) {
    if (row[key] !== undefined && typeof row[key] !== 'string') throw shapeError('缺口核对');
  }
  return row as unknown as MissingCheckView;
}

/** 把对象里的 undefined 丢掉拼查询串；空对象不带 `?`。 */
function withQuery(path: string, query: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text === '' ? path : `${path}?${text}`;
}

/** 建 Intent 的 body：`action` 只选路径，`to` 只允许 static 带。 */
function downloadBodyOf(input: CreateDownloadInput, action: CreateDownloadInput['action']): string {
  const { action: _ignored, to, ...rest } = input;
  return JSON.stringify(action === 'static' ? { ...rest, ...(to === undefined ? {} : { to }) } : rest);
}

/**
 * 造一个行情湖客户端。
 * @param doFetch - 注入的 transport（测试替身或页面传入的 `fetch`）。
 * @param options - 单次请求时限。
 * @returns 客户端。
 */
export function createDownloadsApi(doFetch: FetchLike, options: DownloadsApiOptions = {}): DownloadsApi {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function request(path: string, init: FetchInitLike = {}, timeout = timeoutMs): Promise<Record<string, unknown>> {
    const response = await doFetch(`${BASE}${path}`, {
      ...init,
      // 会话头在**调用时**读：页面切换会话后，旧客户端不能继续用旧会话。
      headers: withSessionHeader({
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.headers ?? {}),
      }),
      signal: AbortSignal.timeout(timeout),
    });
    const body = await jsonOf(response);
    if (!response.ok) {
      const code = errorCodeOf(body);
      throw new DownloadsRequestError(
        errorMessageOf(body) ?? `行情湖请求失败(HTTP ${response.status})`,
        { ...(code === undefined ? {} : { code }), status: response.status },
      );
    }
    if (body === null) throw new DownloadsRequestError('行情湖响应不是 JSON 对象。', { status: response.status });
    return body;
  }

  const post = (path: string, value: unknown): Promise<Record<string, unknown>> => request(path, {
    method: 'POST',
    body: JSON.stringify(value),
  });

  /** 信封；所有 `/lake/*` 读接口都必须带它（只读与版本是页面的禁用条件）。 */
  function envelopeOf(body: Record<string, unknown>, what: string): { readOnly: boolean; revision: number } {
    if (typeof body['readOnly'] !== 'boolean' || !isNumber(body['revision'])) throw shapeError(what);
    return { readOnly: body['readOnly'], revision: body['revision'] };
  }

  function intentOf(body: Record<string, unknown>): IntentView {
    return intentViewOf(body['intent']);
  }

  /** 控制类写入口的回执：信封不能丢（只读实例可能在打开页面之后才出现）。 */
  function intentResultOf(body: Record<string, unknown>): IntentResult {
    return { ...envelopeOf(body, '意图'), intent: intentOf(body) };
  }

  /**
   * 202 回执只保证 `intent.id`（写已经成功，不能被一个不完整的视图改成失败）；
   * 完整视图能证过就一起带上，界面可以立刻画状态。
   */
  function createdOf(body: Record<string, unknown>): CreateIntentResult {
    const envelope = envelopeOf(body, '下载意图');
    const raw = recordOf(body['intent']);
    if (raw === null || typeof raw['id'] !== 'string' || raw['id'] === '') throw shapeError('下载意图');
    let intent: IntentView | undefined;
    try {
      intent = intentViewOf(raw);
    } catch {
      intent = undefined;
    }
    return { ...envelope, intentId: raw['id'], ...(intent === undefined ? {} : { intent }) };
  }

  return {
    async listIntents() {
      const body = await request('/intents');
      const envelope = envelopeOf(body, '意图列表');
      const intents = body['intents'];
      if (!Array.isArray(intents)) throw shapeError('意图列表');
      return { ...envelope, intents: intents.map(intentViewOf) };
    },

    async getIntent(intentId) {
      /*
       * 单条视图要展开每条序列的覆盖；全市场 Intent 5000+ 条序列时实测十几秒。
       * 进度轮询不能按普通读接口的 10s 判超时 —— 那会把一次正常的慢读报成失败。
       */
      const body = await request(`/intents/${encodeURIComponent(intentId)}`, {}, Math.max(timeoutMs, 60_000));
      return intentOf(body);
    },

    async getIntentProgress(intentId) {
      // 全市场 Intent 要扫上万条缓存水位；普通读接口的 10s 在这里偏紧。
      const body = await request(`/intents/${encodeURIComponent(intentId)}/progress`, {}, Math.max(timeoutMs, 20_000));
      return intentProgressViewOf(body['progress']);
    },

    async getLakeRoot() {
      const body = await request('/status');
      const root = body['root'];
      if (typeof root !== 'string' || root === '') throw shapeError('湖根');
      return root;
    },

    async listInstallations() {
      const body = await request('/installations');
      const envelope = envelopeOf(body, '安装状态');
      const rows = body['installations'];
      if (!Array.isArray(rows)) throw shapeError('安装状态');
      return {
        ...envelope,
        installations: rows.map((raw) => {
          if (typeof raw !== 'object' || raw === null) throw shapeError('安装状态');
          const row = raw as Record<string, unknown>;
          const text = (key: string): string => {
            if (typeof row[key] !== 'string') throw shapeError('安装状态');
            return row[key];
          };
          const num = (key: string): number => {
            if (typeof row[key] !== 'number' || !Number.isFinite(row[key])) throw shapeError('安装状态');
            return row[key];
          };
          const state = text('state');
          if (!['installing', 'installed', 'incomplete', 'failed', 'paused'].includes(state)) throw shapeError('安装状态');
          return {
            id: text('id'), venue: text('venue'), marketType: text('marketType'),
            state: state as InstallationView['state'],
            coveragePct: num('coveragePct'), symbolsTotal: num('symbolsTotal'), symbolsDone: num('symbolsDone'),
            seriesTotal: num('seriesTotal'), seriesDone: num('seriesDone'), bytes: num('bytes'),
            ...(typeof row['latestAt'] === 'number' ? { latestAt: row['latestAt'] } : {}),
            intentCount: num('intentCount'), paperExecutorId: text('paperExecutorId'), updatedAt: num('updatedAt'),
          };
        }),
      };
    },

    async listSuppressions() {
      const body = await request('/suppressions');
      // 信封仍要验（host 改形状要炸在这里）；但返回值按 brief 只给数组，
      // readOnly/版本从 listIntents() 取。
      envelopeOf(body, '暂停列表');
      const suppressions = body['suppressions'];
      if (!Array.isArray(suppressions)) throw shapeError('暂停列表');
      return suppressions.map(suppressionOf);
    },

    async createStatic(input) {
      return createdOf(await request('/downloads/static?view=brief', {
        method: 'POST',
        body: downloadBodyOf(input, 'static'),
      }));
    },

    async createLatest(input) {
      return createdOf(await request('/downloads/latest?view=brief', {
        method: 'POST',
        body: downloadBodyOf(input, 'latest'),
      }));
    },

    async subscribe(input) {
      return createdOf(await request('/subscriptions?view=brief', {
        method: 'POST',
        body: downloadBodyOf(input, 'follow'),
      }));
    },

    async pauseIntent(intentId) {
      return intentResultOf(await post(`/intents/${encodeURIComponent(intentId)}/pause`, {}));
    },

    async resumeIntent(intentId) {
      return intentResultOf(await post(`/intents/${encodeURIComponent(intentId)}/resume`, {}));
    },

    async retryIntent(intentId) {
      return intentResultOf(await post(`/intents/${encodeURIComponent(intentId)}/retry`, {}));
    },

    async deleteIntent(intentId) {
      const body = await request(`/intents/${encodeURIComponent(intentId)}`, { method: 'DELETE' });
      const envelope = envelopeOf(body, '删除意图');
      if (typeof body['removed'] !== 'boolean') throw shapeError('删除意图');
      return { ...envelope, removed: body['removed'] };
    },

    async extendIntent(intentId, patch) {
      return intentResultOf(await post(`/intents/${encodeURIComponent(intentId)}/extend`, patch));
    },

    async listSeries(query = {}) {
      // host 对 intentId + from/to 回 400：窗口要么由 Intent 决定，要么由调用方给，
      // 同时给等于问两个不同的问题。本地就拒绝，别让一次请求换来「另一个问题的答案」。
      if (query.intentId !== undefined && (query.from !== undefined || query.to !== undefined)) {
        throw new Error('listSeries: intentId 与 from/to 互斥（窗口由 Intent 决定）。');
      }
      const body = await request(withQuery('/series', {
        intentId: query.intentId,
        venue: query.venue,
        marketType: query.marketType,
        symbol: query.symbol,
        kind: query.kind,
        tf: query.tf,
        from: query.from,
        to: query.to,
        cursor: query.cursor,
        limit: query.limit,
      }));
      const envelope = envelopeOf(body, '序列列表');
      const series = body['series'];
      const nextCursor = body['nextCursor'];
      if (!Array.isArray(series) || !(nextCursor === null || typeof nextCursor === 'string')) {
        throw shapeError('序列列表');
      }
      return { ...envelope, series: series.map(seriesViewOf), nextCursor };
    },
    async getMarketCoverage(venue, marketType) {
      const body = await request(`/markets/${encodeURIComponent(venue)}/${encodeURIComponent(marketType)}/coverage`);
      return marketCoverageViewOf(body, venue, marketType);
    },
    async indexMarketCoverage(venue, marketType) {
      const body = await request(`/markets/${encodeURIComponent(venue)}/${encodeURIComponent(marketType)}/index`, { method: 'POST' });
      return marketCoverageViewOf(body, venue, marketType);
    },
    async listMarkets() {
      const body = await request('/markets');
      const envelope = envelopeOf(body, '市场列表');
      const markets = body['markets'];
      if (!Array.isArray(markets)) throw shapeError('市场列表');
      return { ...envelope, markets: markets.map(marketViewOf) };
    },

    async listSymbols(query) {
      const body = await request(withQuery(
        `/markets/${encodeURIComponent(query.venue)}/${encodeURIComponent(query.marketType)}/symbols`,
        { q: query.q, order: query.order, limit: query.limit, cursor: query.cursor },
      ));
      const envelope = envelopeOf(body, '标的列表');
      const symbols = body['symbols'];
      const nextCursor = body['nextCursor'];
      if (!stringsOf(symbols)
        || !(nextCursor === null || typeof nextCursor === 'string')
        || !isNumber(body['total'])
        || !oneOf(body['order'], SYMBOL_ORDERS)) {
        throw shapeError('标的列表');
      }
      return { ...envelope, symbols, nextCursor, total: body['total'], order: body['order'] };
    },

    async getCoverage(key) {
      const body = await request(withQuery('/coverage', {
        venue: key.venue,
        marketType: key.marketType,
        symbol: key.symbol,
        kind: key.kind,
        tf: key.tf,
      }));
      const envelope = envelopeOf(body, '覆盖');
      return { ...envelope, series: seriesViewOf(body['series']) };
    },

    async getStorage() {
      const body = await request('/storage');
      const envelope = envelopeOf(body, '存储');
      return { ...envelope, storage: storageViewOf(body) };
    },

    async getChecks(query = {}) {
      const body = await request(withQuery('/missing-checks', {
        venue: query.venue,
        marketType: query.marketType,
        symbol: query.symbol,
        kind: query.kind,
        verified: query.verified,
      }));
      const envelope = envelopeOf(body, '缺口核对');
      const checks = body['checks'];
      if (!Array.isArray(checks)) throw shapeError('缺口核对');
      return { ...envelope, checks: checks.map(missingCheckOf) };
    },

    async upsertCheck(row) {
      const body = await post('/missing-checks', row);
      const envelope = envelopeOf(body, '缺口核对');
      const check = body['check'];
      return {
        ...envelope,
        ...(check === undefined ? {} : { check: missingCheckOf(check) }),
      };
    },

    async getCalendar(query) {
      const body = await request(withQuery('/calendar', {
        venue: query.venue,
        marketType: query.marketType,
      }));
      const envelope = envelopeOf(body, '日历');
      return { ...envelope, calendar: calendarOf(body['calendar'], '日历') };
    },

    async putCalendar(rows) {
      const body = await request('/calendar', {
        method: 'PUT',
        body: JSON.stringify({ rows }),
      });
      envelopeOf(body, '日历');
      // host P3（Task 14）还没落地，响应里的 calendar 只是可选的刷新结果；
      // 不拿它当「写成功」的前提，否则 host 一改回执就会把成功的写报成失败。
      if (body['calendar'] !== undefined) calendarOf(body['calendar'], '日历');
    },
  };
}
