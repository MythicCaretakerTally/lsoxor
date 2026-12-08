// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * AI 列的共享模型:定义归一化、值的 wire 形状、刷新护栏与列 id 规则。
 *
 * 定义属于 `watchlist.json` 的用户意图;值存在宿主 SQLite 与前端 IndexedDB。
 * 这里不碰存储,只做两半都要遵守的约束与转换。
 *
 * @module dsh-invest-watchlist/shared/ai
 */

import type { WatchlistAiColumn, WatchlistAiMetric } from 'dsh-invest/client/service';

/** AI 列的上下限与调用护栏。 */
export const AI_LIMITS = {
  columns: 20,
  metrics: 2,
  rows: 60,
  name: 12,
  label: 6,
  prompt: 2_000,
  suffix: 8,
  concurrency: 4,
  callTimeoutMs: 20_000,
  refreshTimeoutMs: 120_000,
  maxTokens: 1_600,
  webRounds: 3,
  refreshesPerMinute: 6,
  /** 一次运行历史读取的上限;运行详情只展示最近的这些条。 */
  runHistory: 50,
  /**
   * group 模式按块调用;一块最多 20 行,35 秒一块,三块仍在一列 120 秒的
   * 刷新总超时之内。整组 60 行一次要的输出容易被截断成 missing-values。
   */
  groupCallTimeoutMs: 35_000,
  /** group 模式单次最多喂多少行;整组 60 行一次要的输出容易被截断。 */
  groupChunkRows: 20,
} as const;

/** 一列在表格里的合成 id 前缀。 */
export const AI_COLUMN_PREFIX = 'dsh-invest-watchlist:ai.';

/** 一条值的状态。 */
export type AiValueStatus = 'ok' | 'error';

/** 一条刷新出来的值。 */
export interface AiValueCell {
  readonly columnId: string;
  readonly metricIndex: number;
  readonly membershipId: string;
  readonly num?: number;
  readonly text?: string;
  readonly status: AiValueStatus;
  readonly error?: string;
  readonly computedAt: number;
  /** 产生这条值时的定义指纹;只在宿主内部用。 */
  readonly definitionHash?: string;
}

/** 一次模型调用的用量。 */
export interface AiUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens?: number;
}

/** 一个指标的一次刷新。 */
export interface AiRun {
  /** 历史记录 id;`GET /ai/runs` 才有,最新快照里没有。 */
  readonly id?: number;
  readonly columnId: string;
  readonly metricIndex: number;
  /** 单行刷新时是 membership id;整列刷新没有。 */
  readonly membershipId?: string;
  readonly startedAt: number;
  readonly finishedAt: number;
  /** 本次真实发出的模型调用数。 */
  readonly calls: number;
  /** 本次覆盖的行数。 */
  readonly rows?: number;
  /** 本次失败的行数。 */
  readonly failed?: number;
  readonly usage?: AiUsage;
  readonly status: 'ok' | 'partial' | 'error';
  readonly error?: string;
  /** 可选的数据降级原因(行情未取到 / 联网不可用)。 */
  readonly degraded?: string;
}

/** `GET /ai/values` 的一份快照。 */
export interface AiGroupSnapshot {
  readonly groupId: string;
  readonly savedAt: number;
  /** 定义已变、值来自旧定义的列 id。 */
  readonly stale: readonly string[];
  readonly values: readonly AiValueCell[];
  readonly runs: readonly AiRun[];
}

/** 一条模型返回的、已经对齐到 membership 的值。 */
export interface AiComputedValue {
  readonly membershipId: string;
  readonly num?: number;
  readonly text?: string;
  readonly error?: string;
}

/** 一个指标一次刷新的结果(不落库)。 */
export interface AiMetricOutcome {
  readonly values: readonly AiComputedValue[];
  readonly calls: number;
  readonly usage: AiUsage;
  readonly status: 'ok' | 'partial' | 'error';
  readonly error?: string;
  readonly degraded?: string;
}

/** 是否 AI 列 id。 */
export function isAiColumnId(id: string): boolean {
  return id.startsWith(AI_COLUMN_PREFIX);
}

/** 从合成列 id 取列定义 id。 */
export function aiColumnIdOf(contributionId: string): string {
  return contributionId.slice(AI_COLUMN_PREFIX.length);
}

/** 合成列 id。 */
export function aiContributionId(columnId: string): string {
  return `${AI_COLUMN_PREFIX}${columnId}`;
}

/** 单行刷新在客户端状态里的键(列 + membership)。 */
export function aiCellKey(columnId: string, membershipId: string): string {
  return `${columnId}\u0000${membershipId}`;
}

/** 生成一个列 id。 */
export function newAiColumnId(): string {
  return `col-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** 生成一个指标 id。 */
export function newAiMetricId(): string {
  return `met-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** 按 code point 截断。 */
export function codePointsOf(value: string, max: number): string {
  const points = [...value];
  return points.length <= max ? value : points.slice(0, max).join('');
}

/**
 * AI 文本值的长度上限。
 *
 * 不是 12:一个文本指标可以带回两行(用换行分隔),例如
 * 「方向 + 五档概率」与「塔罗牌面 + 解读」。分成两个指标会让两段来自
 * 两次独立调用,牌面和解读对不上;同一次调用带回两行才是同一份判断。
 * 单元格仍只画两行,所以上限按两行中文的宽度给。
 */
export const AI_TEXT_MAX = 48;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function oneOf<T extends string>(value: unknown, options: readonly T[]): T | undefined {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? value as T : undefined;
}

function finiteOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

const MODES = ['each', 'group'] as const;
const KINDS = ['number', 'text'] as const;
const DIRECTIONS = ['higher-is-up', 'lower-is-up', 'none'] as const;
const DECIMALS = [0, 1, 2, 3] as const;

/**
 * 归一化一个指标定义;越界或无法判断的项丢弃。
 * @param raw - 文档里的任意值。
 * @returns 合法指标,或 undefined。
 */
export function normalizeAiMetric(raw: unknown): WatchlistAiMetric | undefined {
  if (!isRecord(raw)) return undefined;
  const id = nonEmpty(raw['id']);
  const prompt = nonEmpty(raw['prompt']);
  const mode = oneOf(raw['mode'], MODES);
  const kind = oneOf(raw['kind'], KINDS);
  const provider = nonEmpty(raw['provider']);
  const model = nonEmpty(raw['model']);
  if (id === undefined || prompt === undefined || mode === undefined || kind === undefined
    || provider === undefined || model === undefined) return undefined;
  const label = nonEmpty(raw['label']);
  const decimals = kind === 'number' && typeof raw['decimals'] === 'number'
    && (DECIMALS as readonly number[]).includes(raw['decimals'])
    ? raw['decimals'] as 0 | 1 | 2 | 3
    : undefined;
  const suffix = kind === 'number' && typeof raw['suffix'] === 'string'
    ? codePointsOf(raw['suffix'].trim(), AI_LIMITS.suffix)
    : undefined;
  const direction = kind === 'number' ? oneOf(raw['direction'], DIRECTIONS) : undefined;
  return {
    id,
    ...(label === undefined ? {} : { label: codePointsOf(label, AI_LIMITS.label) }),
    prompt: codePointsOf(prompt, AI_LIMITS.prompt),
    mode,
    kind,
    ...(decimals === undefined ? {} : { decimals }),
    ...(suffix === undefined || suffix === '' ? {} : { suffix }),
    ...(direction === undefined ? {} : { direction }),
    provider,
    model,
    ...(raw['web'] === true ? { web: true } : {}),
  };
}

/**
 * 归一化一列 AI 列定义。
 * @param raw - 文档里的任意值。
 * @returns 合法列,或 undefined。
 */
export function normalizeAiColumn(raw: unknown): WatchlistAiColumn | undefined {
  if (!isRecord(raw)) return undefined;
  const id = nonEmpty(raw['id']);
  const name = nonEmpty(raw['name']);
  if (id === undefined || name === undefined) return undefined;
  if (!Array.isArray(raw['metrics'])) return undefined;
  const metrics: WatchlistAiMetric[] = [];
  const metricIds = new Set<string>();
  for (const entry of raw['metrics']) {
    const metric = normalizeAiMetric(entry);
    if (metric === undefined || metricIds.has(metric.id)) continue;
    metricIds.add(metric.id);
    metrics.push(metric);
    if (metrics.length >= AI_LIMITS.metrics) break;
  }
  if (metrics.length === 0) return undefined;
  // 两个指标时标签必填且互不相同;缺了标签就退回指标 id 的短后缀,
  // 不让一列「两个值却分不清哪行是哪行」。
  if (metrics.length === 2) {
    const labels = metrics.map((metric, index) => metric.label ?? `#${String(index + 1)}`);
    if (labels[0] === labels[1]) {
      metrics[1] = { ...metrics[1]!, label: `${labels[0]} 2` };
    }
  }
  return { id, name: codePointsOf(name, AI_LIMITS.name), metrics };
}

/**
 * 归一化一个分组的 AI 列数组。
 * @param raw - `group.aiColumns`。
 * @returns 合法列(最多 20 个,id 去重)。
 */
export function normalizeAiColumns(raw: unknown): WatchlistAiColumn[] {
  if (!Array.isArray(raw)) return [];
  const columns: WatchlistAiColumn[] = [];
  const ids = new Set<string>();
  for (const entry of raw) {
    const column = normalizeAiColumn(entry);
    if (column === undefined || ids.has(column.id)) continue;
    ids.add(column.id);
    columns.push(column);
    if (columns.length >= AI_LIMITS.columns) break;
  }
  return columns;
}

/** 一个指标的标签(缺省用列名)。 */
export function aiMetricLabel(column: WatchlistAiColumn, metric: WatchlistAiMetric, index: number): string {
  return metric.label ?? (column.metrics.length === 1 ? column.name : `${column.name} ${String(index + 1)}`);
}

/** 一列的表头信息。 */
export function aiHeaderOf(column: WatchlistAiColumn): { readonly name: string; readonly labels: readonly string[] } {
  return {
    name: column.name,
    labels: column.metrics.map((metric, index) => aiMetricLabel(column, metric, index)),
  };
}

/** 一个指标的展示格式。 */
export function formatAiNumber(value: number, metric: WatchlistAiMetric, locale: string | undefined): string {
  const digits = metric.decimals ?? 0;
  const text = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  }).format(value);
  return `${text}${metric.suffix ?? ''}`;
}

/** 定义指纹:值来自哪一版定义。 */
export function aiDefinitionHash(metric: WatchlistAiMetric): string {
  const raw = JSON.stringify([
    metric.prompt,
    metric.mode,
    metric.kind,
    metric.decimals ?? 0,
    metric.suffix ?? '',
    metric.direction ?? 'higher-is-up',
    metric.provider,
    metric.model,
    metric.web === true,
  ]);
  let hash = 0x811c9dc5;
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/** 一次刷新预计的模型调用数(用于批量刷新确认)。 */
export function aiCallEstimate(column: WatchlistAiColumn, rowCount: number): number {
  const rows = Math.min(Math.max(0, rowCount), AI_LIMITS.rows);
  let calls = 0;
  for (const metric of column.metrics) calls += metric.mode === 'group' ? 1 : rows;
  return calls;
}

/** 归一化一条值。 */
function normalizeAiValue(raw: unknown): AiValueCell | undefined {
  if (!isRecord(raw)) return undefined;
  const columnId = nonEmpty(raw['columnId']);
  const membershipId = nonEmpty(raw['membershipId']);
  const metricIndex = finiteOrUndefined(raw['metricIndex']);
  if (columnId === undefined || membershipId === undefined || metricIndex === undefined) return undefined;
  const status = raw['status'] === 'error' ? 'error' : 'ok';
  const num = finiteOrUndefined(raw['num']);
  const text = typeof raw['text'] === 'string' ? raw['text'] : undefined;
  const error = typeof raw['error'] === 'string' && raw['error'] !== '' ? raw['error'] : undefined;
  return {
    columnId,
    membershipId,
    metricIndex: Math.max(0, Math.trunc(metricIndex)),
    ...(num === undefined ? {} : { num }),
    ...(text === undefined ? {} : { text }),
    status,
    ...(error === undefined ? {} : { error }),
    computedAt: finiteOrUndefined(raw['computedAt']) ?? 0,
  };
}

function normalizeAiRun(raw: unknown): AiRun | undefined {
  if (!isRecord(raw)) return undefined;
  const columnId = nonEmpty(raw['columnId']);
  const metricIndex = finiteOrUndefined(raw['metricIndex']);
  if (columnId === undefined || metricIndex === undefined) return undefined;
  const usage = isRecord(raw['usage'])
    ? {
      inputTokens: finiteOrUndefined(raw['usage']['inputTokens']) ?? 0,
      outputTokens: finiteOrUndefined(raw['usage']['outputTokens']) ?? 0,
      ...(finiteOrUndefined(raw['usage']['totalTokens']) === undefined
        ? {}
        : { totalTokens: finiteOrUndefined(raw['usage']['totalTokens']) }),
    }
    : undefined;
  const status = raw['status'] === 'ok' || raw['status'] === 'partial' || raw['status'] === 'error'
    ? raw['status']
    : 'error';
  const membershipId = nonEmpty(raw['membershipId']);
  const rows = finiteOrUndefined(raw['rows']);
  const failed = finiteOrUndefined(raw['failed']);
  const id = finiteOrUndefined(raw['id']);
  return {
    ...(id === undefined ? {} : { id: Math.max(0, Math.trunc(id)) }),
    columnId,
    metricIndex: Math.max(0, Math.trunc(metricIndex)),
    ...(membershipId === undefined ? {} : { membershipId }),
    startedAt: finiteOrUndefined(raw['startedAt']) ?? 0,
    finishedAt: finiteOrUndefined(raw['finishedAt']) ?? 0,
    calls: finiteOrUndefined(raw['calls']) ?? 0,
    ...(rows === undefined ? {} : { rows: Math.max(0, Math.trunc(rows)) }),
    ...(failed === undefined ? {} : { failed: Math.max(0, Math.trunc(failed)) }),
    ...(usage === undefined ? {} : { usage }),
    status,
    ...(typeof raw['error'] === 'string' && raw['error'] !== '' ? { error: raw['error'] } : {}),
    ...(typeof raw['degraded'] === 'string' && raw['degraded'] !== '' ? { degraded: raw['degraded'] } : {}),
  };
}

/**
 * 归一化一组运行记录。
 * @param raw - `GET /ai/runs` 返回的 `runs`。
 * @returns 合法记录;坏条目丢弃。
 */
export function normalizeAiRuns(raw: unknown): AiRun[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeAiRun).filter((run): run is AiRun => run !== undefined);
}

/**
 * 归一化宿主返回的 AI 值快照。
 * @param raw - `GET /ai/values` 或刷新返回的 JSON。
 * @param groupId - 期望的分组 id。
 * @returns 快照;形状不对时 `undefined`。
 */
export function normalizeAiSnapshot(raw: unknown, groupId: string): AiGroupSnapshot | undefined {
  if (!isRecord(raw)) return undefined;
  const rawGroup = typeof raw['groupId'] === 'string' && raw['groupId'] !== '' ? raw['groupId'] : groupId;
  const values = Array.isArray(raw['values']) ? raw['values'].map(normalizeAiValue).filter((one): one is AiValueCell => one !== undefined) : [];
  const runs = Array.isArray(raw['runs']) ? raw['runs'].map(normalizeAiRun).filter((one): one is AiRun => one !== undefined) : [];
  const stale = Array.isArray(raw['stale'])
    ? raw['stale'].filter((one): one is string => typeof one === 'string')
    : [];
  return {
    groupId: rawGroup,
    savedAt: finiteOrUndefined(raw['savedAt']) ?? Date.now(),
    stale,
    values,
    runs,
  };
}

/** 一条值的可读文本。 */
export function aiCellText(cell: AiValueCell | undefined, metric: WatchlistAiMetric, locale: string | undefined): string {
  if (cell === undefined) return '—';
  if (cell.status === 'ok') {
    if (metric.kind === 'number' && cell.num !== undefined) return formatAiNumber(cell.num, metric, locale);
    if (metric.kind === 'text' && cell.text !== undefined) return codePointsOf(cell.text, AI_TEXT_MAX);
    return '—';
  }
  // 失败时保留旧值(宿主不覆盖 num/text);没有旧值就是 `—`。
  if (metric.kind === 'number' && cell.num !== undefined) return formatAiNumber(cell.num, metric, locale);
  if (metric.kind === 'text' && cell.text !== undefined) return codePointsOf(cell.text, AI_TEXT_MAX);
  return '—';
}
