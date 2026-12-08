// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * AI 列的服务面:读值、刷新、单飞、限流与落盘。
 *
 * 定义从 `watchlist.json` 读,值写作用域自己的 SQLite。刷新入口有两处(页面 HTTP
 * 与 agent 动作),它们共用这里的护栏与计算。
 *
 * @module dsh-invest-watchlist/host/ai/service
 */

import { instrumentRefKey } from 'dsh-invest/identity';
import type {
  WatchlistAiColumn,
  WatchlistAiMetric,
  WatchlistDocument,
  WatchlistHostService,
  WatchlistItem,
  WatchlistQuote,
  WatchlistScope,
} from 'dsh-invest/client/service';
import {
  AI_LIMITS,
  aiDefinitionHash,
  normalizeAiColumns,
  type AiGroupSnapshot,
  type AiRun,
  type AiUsage,
  type AiValueCell,
} from '../../shared/ai.ts';
import type { LlmLike } from '../dynamic.ts';
import type { WebLike } from '../web-tools.ts';
import { computeMetric, type AiComputeItem } from './compute.ts';
import { aiDbPath, createAiStore, type AiDiskStore, type AiStoredSnapshot, type AiStoredValue } from './store.ts';

/** 业务失败。 */
export interface AiServiceFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly retryAfterMs?: number;
}

/** 一次刷新的结果。 */
export interface AiRefreshResult {
  readonly ok: true;
  readonly snapshot: AiGroupSnapshot;
  readonly calls: number;
  readonly usage: AiUsage;
  readonly failed: number;
  readonly truncated: boolean;
}

/** 服务依赖。 */
export interface AiServiceDeps {
  readonly service: WatchlistHostService;
  readonly homeDir: string;
  /** 模型服务可能晚到;每次刷新现取。 */
  readonly llm?: () => LlmLike | undefined;
  readonly web?: () => WebLike | undefined;
  readonly warn?: (message: string) => void;
}

/** 服务面。 */
export interface AiService {
  values(scope: WatchlistScope, groupId: string): Promise<{ ok: true; snapshot: AiGroupSnapshot } | AiServiceFailure>;
  refresh(
    scope: WatchlistScope,
    groupId: string,
    columnId: string,
    locale?: 'zh' | 'en',
    membershipId?: string,
  ): Promise<AiRefreshResult | AiServiceFailure>;
  runs(
    scope: WatchlistScope,
    groupId: string,
    columnId: string,
    limit?: number,
  ): Promise<{ ok: true; runs: AiRun[] } | AiServiceFailure>;
  close(): void;
}

function scopeKeyOf(scope: WatchlistScope): string {
  return scope.kind === 'global' ? 'global' : `workspace:${scope.workspace}`;
}

function groupOf(document: WatchlistDocument, groupId: string): WatchlistDocument['groups'][number] | undefined {
  return document.groups.find((group) => group.id === groupId);
}

/**
 * 一个分组视图里的 membership(父分组带子分组)。
 * @param document - 文档。
 * @param groupId - 分组 id。
 * @returns 去重前、按置顶/顺序排好的 membership。
 */
function membersOf(document: WatchlistDocument, groupId: string): WatchlistItem[] {
  const childIds = new Set(document.groups.filter((group) => group.parentId === groupId).map((group) => group.id));
  return document.items
    .filter((item) => item.groupId === groupId || childIds.has(item.groupId))
    .sort((left, right) => {
      if ((left.pinned === true) !== (right.pinned === true)) return left.pinned === true ? -1 : 1;
      return left.order - right.order;
    });
}

function upsertColumn(columns: readonly WatchlistAiColumn[], column: WatchlistAiColumn): WatchlistAiColumn[] {
  const index = columns.findIndex((one) => one.id === column.id);
  if (index < 0) return [...columns, column];
  return columns.map((one) => one.id === column.id ? column : one);
}

/** 用定义值造一条落库的值。 */
function storedValues(
  column: WatchlistAiColumn,
  metric: WatchlistAiMetric,
  metricIndex: number,
  items: readonly AiComputeItem[],
  outcome: Awaited<ReturnType<typeof computeMetric>>,
  now: number,
): AiStoredValue[] {
  const hash = aiDefinitionHash(metric);
  const byMember = new Map(outcome.values.map((value) => [value.membershipId, value]));
  return items.map((item) => {
    const value = byMember.get(item.membershipId);
    const base = {
      columnId: column.id,
      metricIndex,
      membershipId: item.membershipId,
      computedAt: value?.error === undefined ? now : 0,
      definitionHash: hash,
    };
    if (value === undefined) return { ...base, status: 'error', error: 'missing' } as AiStoredValue;
    if (value.error !== undefined) {
      return { ...base, status: 'error', error: value.error } as AiStoredValue;
    }
    return {
      ...base,
      status: 'ok',
      ...(value.num === undefined ? {} : { num: value.num }),
      ...(value.text === undefined ? {} : { text: value.text }),
    } as AiStoredValue;
  });
}

/**
 * 造一个 AI 服务。
 * @param deps - 宿主服务、home 与模型。
 * @returns 服务面。
 */
export function createAiService(deps: AiServiceDeps): AiService {
  const stores = new Map<string, AiDiskStore>();
  /** 一列的在途刷新:键是作用域+列,值是 `*`(整列)或 membership id。 */
  const refreshing = new Map<string, Set<string>>();
  const recent = new Map<string, number[]>();
  const pruned = new Map<string, string>();
  const knownGroups = new Map<string, string>();

  const storeFor = (scope: WatchlistScope): AiDiskStore => {
    const key = scopeKeyOf(scope);
    const existing = stores.get(key);
    if (existing !== undefined) return existing;
    const store = createAiStore({ path: aiDbPath(scope, deps.homeDir), warn: deps.warn });
    stores.set(key, store);
    return store;
  };

  const staleOf = (columns: readonly WatchlistAiColumn[], stored: AiStoredSnapshot): string[] => {
    const byColumn = new Map<string, AiStoredValue[]>();
    for (const value of stored.values) {
      const list = byColumn.get(value.columnId) ?? [];
      list.push(value);
      byColumn.set(value.columnId, list);
    }
    const stale: string[] = [];
    for (const column of columns) {
      const hashes = column.metrics.map((metric) => aiDefinitionHash(metric));
      const values = byColumn.get(column.id) ?? [];
      if (values.some((value) => (value.status !== 'error' || value.computedAt > 0)
        && hashes[value.metricIndex] !== undefined
        && value.definitionHash !== hashes[value.metricIndex])) {
        stale.push(column.id);
      }
    }
    return stale;
  };

  const snapshotOf = (groupId: string, columns: readonly WatchlistAiColumn[], stored: AiStoredSnapshot): AiGroupSnapshot => ({
    groupId,
    savedAt: stored.savedAt,
    stale: staleOf(columns, stored),
    values: stored.values.map((value) => {
      const { definitionHash: _hash, ...rest } = value;
      return rest;
    }),
    runs: stored.runs,
  });

  const pruneIfChanged = (
    scope: WatchlistScope,
    groupId: string,
    columns: readonly WatchlistAiColumn[],
    members: readonly WatchlistItem[],
  ): void => {
    const key = `${scopeKeyOf(scope)}|${groupId}`;
    const signature = `${columns.map((column) => column.id).join(',')}#${members.map((item) => item.id).join(',')}`;
    if (pruned.get(key) === signature) return;
    pruned.set(key, signature);
    storeFor(scope).prune(groupId, columns.map((column) => column.id), members.map((item) => item.id));
  };

  return {
    async values(scope, groupId) {
      const read = await deps.service.get(scope);
      if (!read.ok) return { ok: false, code: read.code, message: read.message };
      const group = groupOf(read.document, groupId);
      if (group === undefined) return { ok: false, code: 'ai-group-missing', message: `分组 '${groupId}' 不存在` };
      const groupIds = read.document.groups.map((one) => one.id);
      const groupSignature = groupIds.join(',');
      if (knownGroups.get(scopeKeyOf(scope)) !== groupSignature) {
        knownGroups.set(scopeKeyOf(scope), groupSignature);
        storeFor(scope).dropGroups(groupIds);
      }
      const columns = normalizeAiColumns(group.aiColumns);
      const members = membersOf(read.document, groupId);
      pruneIfChanged(scope, groupId, columns, members);
      const stored = storeFor(scope).read(groupId);
      return { ok: true, snapshot: snapshotOf(groupId, columns, stored) };
    },

    async refresh(scope, groupId, columnId, locale = 'zh', membershipId) {
      const llm = deps.llm?.();
      if (llm === undefined) {
        return { ok: false, code: 'llm-unavailable', message: '宿主没有可用的模型服务' };
      }
      const web = deps.web?.();
      const scopeKey = scopeKeyOf(scope);
      const flightKey = `${scopeKey}|${columnId}`;
      const token = membershipId ?? '*';
      const flights = refreshing.get(flightKey) ?? new Set<string>();
      // 整列刷新与任何单行刷新互斥;不同行的单行刷新可以并行。
      if (flights.has('*') || flights.has(token) || (membershipId === undefined && flights.size > 0)) {
        return {
          ok: false,
          code: 'ai-busy',
          message: membershipId === undefined ? '这一列正在刷新' : '这一行正在刷新',
          retryAfterMs: 1_000,
        };
      }
      const now = Date.now();
      // 只有整列刷新计入限流;单行刷新是用户在表格里逐格点的,一次一个调用。
      if (membershipId === undefined) {
        const stamps = (recent.get(scopeKey) ?? []).filter((at) => now - at < 60_000);
        if (stamps.length >= AI_LIMITS.refreshesPerMinute) {
          const oldest = stamps[0] ?? now;
          return {
            ok: false,
            code: 'ai-busy',
            message: `刷新太频繁:每分钟最多 ${String(AI_LIMITS.refreshesPerMinute)} 次`,
            retryAfterMs: 60_000 - (now - oldest),
          };
        }
        stamps.push(now);
        recent.set(scopeKey, stamps);
      }
      flights.add(token);
      refreshing.set(flightKey, flights);
      const controller = new AbortController();
      const timer = setTimeout(() => { controller.abort(); }, AI_LIMITS.refreshTimeoutMs);
      try {
        const read = await deps.service.get(scope);
        if (!read.ok) return { ok: false, code: read.code, message: read.message };
        const group = groupOf(read.document, groupId);
        if (group === undefined) return { ok: false, code: 'ai-group-missing', message: `分组 '${groupId}' 不存在` };
        const columns = normalizeAiColumns(group.aiColumns);
        const column = columns.find((one) => one.id === columnId);
        if (column === undefined) return { ok: false, code: 'ai-column-missing', message: `AI 列 '${columnId}' 不存在` };
        const members = membersOf(read.document, groupId);
        let items: readonly WatchlistItem[];
        let truncated = false;
        if (membershipId === undefined) {
          items = members.slice(0, AI_LIMITS.rows);
          truncated = members.length > AI_LIMITS.rows;
        } else {
          const one = members.find((item) => item.id === membershipId);
          if (one === undefined) {
            return { ok: false, code: 'ai-row-missing', message: `这一行不在分组里:${membershipId}` };
          }
          items = [one];
        }
        const targets = items.map((item) => ({
          venue: item.venue,
          ticker: item.ticker,
          ...(item.market === undefined ? {} : { market: item.market }),
        }));
        /*
         * 只读基础字段(price/prev-close/pct/chg/amount/volume)。AI 刷新和表格的
         * 报价订阅共用同一个上游;额外字段会换一条缓存键、多打一次腾讯,正好撞在
         * 表格换列/换组重订报价的那一刻(线上出现过「所有报价源都没有返回这批标的」)。
         */
        let quotes: ReadonlyMap<string, WatchlistQuote> = new Map();
        let quoteDegraded = false;
        if (targets.length > 0) {
          const result = await deps.service.getQuotes(scope, targets);
          if (result.ok) {
            quotes = new Map(result.quotes.map((quote) => [quote.key, quote]));
          } else {
            quoteDegraded = true;
            deps.warn?.(`AI 列行情读取失败:${result.message}`);
          }
        }
        const computeItems: AiComputeItem[] = items.map((item) => {
          const quote = quotes.get(instrumentRefKey(item));
          return {
            membershipId: item.id,
            venue: item.venue,
            ...(item.market === undefined ? {} : { market: item.market }),
            ticker: item.ticker,
            ...(item.name === undefined ? {} : { name: item.name }),
            ...(quote === undefined ? {} : { quote }),
          };
        });
        const stored: AiStoredValue[] = [];
        const runs: AiRun[] = [];
        let calls = 0;
        let usage: AiUsage = { inputTokens: 0, outputTokens: 0 };
        for (const [index, metric] of column.metrics.entries()) {
          const startedAt = Date.now();
          const outcome = await computeMetric({
            llm,
            ...(web === undefined ? {} : { web }),
            metric,
            items: computeItems,
            locale,
            signal: controller.signal,
            ...(deps.warn === undefined ? {} : { warn: deps.warn }),
          });
          const finishedAt = Date.now();
          calls += outcome.calls;
          usage = {
            inputTokens: usage.inputTokens + outcome.usage.inputTokens,
            outputTokens: usage.outputTokens + outcome.usage.outputTokens,
            ...(usage.totalTokens === undefined && outcome.usage.totalTokens === undefined
              ? {}
              : { totalTokens: (usage.totalTokens ?? 0) + (outcome.usage.totalTokens ?? 0) }),
          };
          stored.push(...storedValues(column, metric, index, computeItems, outcome, finishedAt));
          const degraded = [outcome.degraded, quoteDegraded ? 'quote-unavailable' : undefined, truncated ? 'row-limit' : undefined]
            .filter((one): one is string => one !== undefined);
          runs.push({
            columnId: column.id,
            metricIndex: index,
            ...(membershipId === undefined ? {} : { membershipId }),
            startedAt,
            finishedAt,
            calls: outcome.calls,
            rows: computeItems.length,
            failed: outcome.values.filter((value) => value.error !== undefined).length,
            usage: outcome.usage,
            status: outcome.status,
            ...(outcome.error === undefined ? {} : { error: outcome.error }),
            ...(degraded.length === 0 ? {} : { degraded: degraded.join(',') }),
          });
        }
        const store = storeFor(scope);
        store.write(groupId, stored, runs);
        store.appendRuns(groupId, runs);
        // 超过行数上限的成员不属于这次计算,旧值也不能留着 —— 否则定义一改,
        // 这些行永远带着旧 hash,整列被标成 stale。
        if (membershipId === undefined) {
          store.dropMembers(column.id, computeItems.map((item) => item.membershipId));
        }
        pruneIfChanged(scope, groupId, columns, members);
        const after = store.read(groupId);
        const failed = membershipId === undefined
          ? after.values.filter((value) => value.columnId === column.id && value.status === 'error').length
          : stored.filter((value) => value.status === 'error').length;
        return {
          ok: true,
          snapshot: snapshotOf(groupId, columns, after),
          calls,
          usage,
          failed,
          truncated,
        };
      } catch (error) {
        deps.warn?.(`AI 列刷新失败:${error instanceof Error ? error.message : String(error)}`);
        return { ok: false, code: 'script-error', message: error instanceof Error ? error.message : String(error) };
      } finally {
        clearTimeout(timer);
        flights.delete(token);
        if (flights.size === 0) refreshing.delete(flightKey);
      }
    },

    async runs(scope, groupId, columnId, limit = AI_LIMITS.runHistory) {
      const read = await deps.service.get(scope);
      if (!read.ok) return { ok: false, code: read.code, message: read.message };
      const group = groupOf(read.document, groupId);
      if (group === undefined) return { ok: false, code: 'ai-group-missing', message: `分组 '${groupId}' 不存在` };
      if (!normalizeAiColumns(group.aiColumns).some((column) => column.id === columnId)) {
        return { ok: false, code: 'ai-column-missing', message: `AI 列 '${columnId}' 不存在` };
      }
      const capped = Number.isFinite(limit)
        ? Math.max(1, Math.min(Math.trunc(limit), AI_LIMITS.runHistory))
        : AI_LIMITS.runHistory;
      return { ok: true, runs: storeFor(scope).readRuns(columnId, capped) };
    },

    close() {
      for (const store of stores.values()) store.close();
      stores.clear();
      refreshing.clear();
      recent.clear();
      pruned.clear();
      knownGroups.clear();
    },
  };
}

/** 供动作层复用的列写入规划。 */
export function planColumnWrite(
  groups: WatchlistDocument['groups'],
  groupId: string,
  column: WatchlistAiColumn,
): WatchlistDocument['groups'] | undefined {
  const group = groups.find((one) => one.id === groupId);
  if (group === undefined) return undefined;
  const columns = upsertColumn(normalizeAiColumns(group.aiColumns), column);
  return groups.map((one) => one.id === groupId ? { ...one, aiColumns: columns } : one);
}

/** 供动作层复用的列删除规划。 */
export function planColumnRemove(
  groups: WatchlistDocument['groups'],
  groupId: string,
  columnId: string,
): WatchlistDocument['groups'] | undefined {
  const group = groups.find((one) => one.id === groupId);
  if (group === undefined) return undefined;
  const columns = normalizeAiColumns(group.aiColumns).filter((one) => one.id !== columnId);
  return groups.map((one) => one.id === groupId ? { ...one, aiColumns: columns } : one);
}

/** 一个值的成功/失败计数。 */
export function failedCount(values: readonly AiValueCell[]): number {
  return values.filter((value) => value.status === 'error').length;
}
