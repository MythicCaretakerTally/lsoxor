// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 动作页签的纯投影：Compose 分组、目录分组/搜索、痕迹筛选。
 *
 * 不碰 DOM、不拿翻译 —— 关键词与标签留在组件里，这样这一层可以直接测。
 * @module dsh-invest-executor-context/client/actions-model
 */

import type { ActionView, ExecutorSessionView } from 'dsh-invest-executor-api';
import type { ActionCatalogEntry, ActionTrace } from './action-catalog.ts';

/** 一组 Compose 动作（同一个 executor，或 compose 级）。 */
export interface ComposeActionGroup {
  readonly id: string;
  /** 账户标签；compose 组为空，由组件补「Compose」。 */
  readonly label: string;
  readonly mode: string;
  readonly available: number;
  readonly total: number;
  readonly rows: readonly ActionView[];
}

/** schema 里的一个顶层参数。 */
export interface SchemaParam {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly description?: string;
}

/** 目录的一组。 */
export interface CatalogGroup {
  readonly id: string;
  readonly actions: readonly ActionCatalogEntry[];
}

/**
 * 按 executor 给 `view.actions` 分组；compose 组永远最后。
 *
 * 空组不画：一个没有任何动作的 executor 只会制造噪音。未知 executor id 不丢，
 * 排在已知 executor 之后、compose 之前。
 * @param view - 会话视图。
 * @returns 有序分组。
 */
export function composeActionGroups(view: ExecutorSessionView): readonly ComposeActionGroup[] {
  const byExecutor = new Map<string, ActionView[]>();
  const composeRows: ActionView[] = [];
  for (const action of view.actions) {
    if (action.target.kind === 'compose') {
      composeRows.push(action);
      continue;
    }
    const id = action.target.executorId;
    const rows = byExecutor.get(id);
    if (rows === undefined) byExecutor.set(id, [action]);
    else rows.push(action);
  }

  const known = new Set(view.executors.map((executor) => executor.executorId));
  const order = view.executors.map((executor) => executor.executorId);
  for (const action of view.actions) {
    if (action.target.kind === 'executor' && !known.has(action.target.executorId)) {
      order.push(action.target.executorId);
      known.add(action.target.executorId);
    }
  }

  const groups: ComposeActionGroup[] = [];
  for (const id of order) {
    const rows = byExecutor.get(id);
    if (rows === undefined || rows.length === 0) continue;
    const executor = view.executors.find((entry) => entry.executorId === id);
    const account = view.accounts.find((entry) => entry.executorId === id);
    groups.push({
      id,
      label: account?.label ?? (executor === undefined ? id : `${executor.venue}/${executor.kind}`),
      mode: executor?.mode ?? '',
      available: rows.filter((row) => row.available !== false).length,
      total: rows.length,
      rows,
    });
  }
  if (composeRows.length > 0) {
    groups.push({
      id: 'compose',
      label: '',
      mode: '',
      available: composeRows.filter((row) => row.available !== false).length,
      total: composeRows.length,
      rows: composeRows,
    });
  }
  return groups;
}

/**
 * 把参数 schema 压成可扫读的顶层参数行。
 *
 * 只读顶层 `properties` / `required`；嵌套结构交给 JSON 视图，不在列表里递归。
 * @param schema - 动作的 args schema。
 * @returns 参数行，保持 properties 的声明顺序。
 */
export function schemaParamsOf(schema: Readonly<Record<string, unknown>>): readonly SchemaParam[] {
  const properties = schema['properties'];
  if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) return [];
  const required = new Set(
    Array.isArray(schema['required'])
      ? schema['required'].filter((value): value is string => typeof value === 'string')
      : [],
  );
  const rows: SchemaParam[] = [];
  for (const [name, value] of Object.entries(properties as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
    const property = value as Record<string, unknown>;
    const type = typeof property['type'] === 'string'
      ? property['type']
      : Array.isArray(property['enum'])
        ? 'enum'
        : property['properties'] !== undefined
          ? 'object'
          : property['items'] !== undefined
            ? 'array'
            : 'any';
    rows.push({
      name,
      type,
      required: required.has(name),
      ...(typeof property['description'] === 'string' ? { description: property['description'] } : {}),
    });
  }
  return rows;
}

/**
 * 目录分组 key：名字第一个 `.` 之前；没有点号归空串（组件渲染「其他」）。
 * @param action - 目录项。
 * @returns 组 id。
 */
export function catalogDomainOf(action: ActionCatalogEntry): string {
  const index = action.name.indexOf('.');
  return index === -1 ? '' : action.name.slice(0, index);
}

/**
 * 按搜索词与执行侧过滤目录。
 * @param actions - 目录项。
 * @param query - 名称/标题子串，忽略大小写。
 * @param side - 全部/宿主/客户端。
 * @returns 过滤后的项，保持输入顺序。
 */
export function filterCatalog(
  actions: readonly ActionCatalogEntry[],
  query: string,
  side: 'all' | 'host' | 'client',
): readonly ActionCatalogEntry[] {
  const needle = query.trim().toLowerCase();
  return actions.filter((action) => {
    if (side !== 'all' && action.side !== side) return false;
    if (needle === '') return true;
    return action.name.toLowerCase().includes(needle) || action.title.toLowerCase().includes(needle);
  });
}

/** 目录排序维度。 */
export type CatalogSort = 'name' | 'calls' | 'side';

/**
 * 按目录排序维度排序；调用次数来自痕迹，平手按名称。
 * @param actions - 已过滤目录。
 * @param sort - 名称/调用次数/执行侧。
 * @param calls - 动作名 → 调用次数。
 * @returns 新数组。
 */
export function sortCatalog(
  actions: readonly ActionCatalogEntry[],
  sort: CatalogSort,
  calls: ReadonlyMap<string, number>,
): readonly ActionCatalogEntry[] {
  return [...actions].sort((a, b) => {
    if (sort === 'calls') {
      const delta = (calls.get(b.name) ?? 0) - (calls.get(a.name) ?? 0);
      if (delta !== 0) return delta;
    } else if (sort === 'side' && a.side !== b.side) {
      return a.side === 'host' ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
}

/**
 * 按动作统计痕迹条数。
 * @param traces - 痕迹。
 * @returns 动作名 → 次数。
 */
export function callCountsOf(traces: readonly ActionTrace[]): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (const trace of traces) map.set(trace.action, (map.get(trace.action) ?? 0) + 1);
  return map;
}

/**
 * 目录按前缀分组，保持首次出现顺序。
 * @param actions - 已过滤的目录项。
 * @returns 分组。
 */
export function catalogGroups(actions: readonly ActionCatalogEntry[]): readonly CatalogGroup[] {
  const groups = new Map<string, ActionCatalogEntry[]>();
  for (const action of actions) {
    const id = catalogDomainOf(action);
    const rows = groups.get(id);
    if (rows === undefined) groups.set(id, [action]);
    else rows.push(action);
  }
  return [...groups].map(([id, rows]) => ({ id, actions: rows }));
}

/** 目录构成统计。 */
export interface ActionStats {
  readonly total: number;
  readonly host: number;
  readonly client: number;
  readonly classes: readonly { readonly key: string; readonly count: number }[];
}

/**
 * 目录构成：宿主/客户端与执行类计数。
 * @param actions - 目录项。
 * @returns 统计。
 */
export function actionStatsOf(actions: readonly ActionCatalogEntry[]): ActionStats {
  const classes = new Map<string, number>();
  let host = 0;
  let client = 0;
  for (const action of actions) {
    if (action.side === 'host') host += 1;
    else client += 1;
    const key = action.class ?? 'unknown';
    classes.set(key, (classes.get(key) ?? 0) + 1);
  }
  return {
    total: actions.length,
    host,
    client,
    classes: [...classes].map(([key, count]) => ({ key, count })),
  };
}

/** 一个动作的耗时聚合。 */
export interface LatencySlice {
  readonly action: string;
  readonly calls: number;
  readonly totalMs: number;
  readonly avgMs: number;
  readonly maxMs: number;
}

/**
 * 按动作聚合耗时，按总耗时降序；超过 `max` 时把尾部合成一个空 action 的「其他」。
 * @param traces - 新到旧。
 * @param max - 最多几段（含「其他」）。
 * @returns 聚合段。
 */
export type LatencySort = 'total' | 'avg' | 'count' | 'name';

export function latencySlicesOf(traces: readonly ActionTrace[], max = 6, sort: LatencySort = 'total'): readonly LatencySlice[] {
  const byAction = new Map<string, { calls: number; totalMs: number; maxMs: number }>();
  for (const trace of traces) {
    const row = byAction.get(trace.action) ?? { calls: 0, totalMs: 0, maxMs: 0 };
    row.calls += 1;
    row.totalMs += trace.ms;
    row.maxMs = Math.max(row.maxMs, trace.ms);
    byAction.set(trace.action, row);
  }
  const rows = [...byAction].map(([action, row]) => ({
    action,
    calls: row.calls,
    totalMs: row.totalMs,
    avgMs: row.calls === 0 ? 0 : Math.round(row.totalMs / row.calls),
    maxMs: row.maxMs,
  }));
  rows.sort((a, b) => {
    if (sort === 'name') return a.action.localeCompare(b.action);
    if (sort === 'count') return b.calls - a.calls || b.totalMs - a.totalMs;
    if (sort === 'avg') return b.avgMs - a.avgMs || b.totalMs - a.totalMs;
    return b.totalMs - a.totalMs;
  });
  if (rows.length <= max) return rows;
  const head = rows.slice(0, Math.max(1, max - 1));
  const tail = rows.slice(Math.max(1, max - 1));
  const calls = tail.reduce((sum, row) => sum + row.calls, 0);
  const totalMs = tail.reduce((sum, row) => sum + row.totalMs, 0);
  return [...head, {
    action: '',
    calls,
    totalMs,
    avgMs: calls === 0 ? 0 : Math.round(totalMs / calls),
    maxMs: tail.reduce((max, row) => Math.max(max, row.maxMs), 0),
  }];
}

/** 时间轴上的一个桶。 */
export interface LatencyBucket {
  readonly start: number;
  readonly end: number;
  readonly calls: number;
  readonly totalMs: number;
}

/**
 * 把痕迹摊到固定数量的时间桶里，用作耗时卡的时间轴。
 * @param traces - 痕迹。
 * @param count - 桶数。
 * @returns 按时间从旧到新的桶。
 */
export function latencyBucketsOf(traces: readonly ActionTrace[], count = 16): readonly LatencyBucket[] {
  if (traces.length === 0) return [];
  const times = traces.map((trace) => trace.at);
  const min = Math.min(...times);
  const max = Math.max(...times);
  if (min === max) return [{ start: min, end: max, calls: traces.length, totalMs: traces.reduce((sum, trace) => sum + trace.ms, 0) }];
  const size = Math.max(1, Math.floor((max - min + 1) / count));
  const buckets = Array.from({ length: count }, (_, index) => ({
    start: min + index * size,
    end: Math.min(max, min + (index + 1) * size - 1),
    calls: 0,
    totalMs: 0,
  }));
  for (const trace of traces) {
    const index = Math.min(count - 1, Math.floor((trace.at - min) / size));
    const bucket = buckets[index]!;
    bucket.calls += 1;
    bucket.totalMs += trace.ms;
  }
  return buckets;
}

/** 上一段时间范围内的痕迹；`all` 没有上一窗口。 */
export function previousTracesOf(traces: readonly ActionTrace[], range: TraceRange, now = Date.now()): readonly ActionTrace[] {
  if (range === 'all') return [];
  const span = range === '5m' ? 5 * 60_000 : 30 * 60_000;
  return traces.filter((trace) => trace.at >= now - span * 2 && trace.at < now - span);
}

/** 痕迹时间范围。 */
export type TraceRange = 'all' | '30m' | '5m';

/**
 * 按时间范围过滤痕迹；`now` 可注入测试。
 * @param traces - 新到旧。
 * @param range - 全部/30 分钟/5 分钟。
 * @param now - 当前时间。
 * @returns 过滤后的痕迹。
 */
export function tracesInRange(traces: readonly ActionTrace[], range: TraceRange, now = Date.now()): readonly ActionTrace[] {
  if (range === 'all') return traces;
  const span = range === '5m' ? 5 * 60_000 : 30 * 60_000;
  return traces.filter((trace) => trace.at >= now - span);
}

/** 调用统计。 */
export interface TraceStats {
  readonly total: number;
  readonly ok: number;
  readonly rejected: number;
  readonly failed: number;
  readonly averageMs: number;
  readonly maxMs: number;
  readonly last: readonly number[];
}

/**
 * 调用结果与耗时统计。
 * @param traces - 新到旧。
 * @returns 统计；没有调用时全是 0。
 */
export function traceStatsOf(traces: readonly ActionTrace[]): TraceStats {
  let ok = 0;
  let rejected = 0;
  let failed = 0;
  let sum = 0;
  let max = 0;
  for (const trace of traces) {
    if (trace.outcome === 'ok') ok += 1;
    else if (trace.outcome === 'rejected') rejected += 1;
    else failed += 1;
    sum += trace.ms;
    max = Math.max(max, trace.ms);
  }
  return {
    total: traces.length,
    ok,
    rejected,
    failed,
    averageMs: traces.length === 0 ? 0 : Math.round(sum / traces.length),
    maxMs: max,
    last: traces.slice(0, 12).map((trace) => trace.ms),
  };
}

/**
 * 痕迹筛选：异常 = 未完成 + 失败。
 * @param traces - 新到旧。
 * @param filter - 全部/异常。
 * @returns 过滤后的痕迹。
 */
export type TraceFilter = 'all' | 'ok' | 'rejected' | 'failed';

export function filterTraces(traces: readonly ActionTrace[], filter: TraceFilter): readonly ActionTrace[] {
  if (filter === 'all') return traces;
  return traces.filter((entry) => entry.outcome === filter);
}
